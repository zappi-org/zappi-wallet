/**
 * [shell] v3 trigger listener. A friend who wants to wake someone's device sends a gift wrap to the server's own
 * Nostr key (see kkachi/trigger). The server keeps one subscription open for that key, so a trigger is handled
 * as the relay receives it, instead of waiting for a poll.
 *
 * Whatever arrives here comes from anyone, so every step is cheap before it is costly: shape and age first,
 * then a cap on volume, then one database check so a wrap seen twice (two relays, a reconnect, a restart)
 * wakes a device once, and only then the keys. The sender is not known and not asked: the wrap is made by a
 * key used once. Nothing is kept of a trigger except that its id was seen.
 */

import { createHash } from 'node:crypto'
import { hexToBytes } from '@noble/hashes/utils.js'
import { nip59, verifyEvent } from 'nostr-tools'
import { GIFT_WRAP_KIND, type NostrEvent } from 'kkachi/protocol'
import { openPushTarget, pushServerPubkey } from 'kkachi/push-target'
import { PUSH_TRIGGER_KIND, parsePushTrigger } from 'kkachi/trigger'
import type { Config, TriggerConfig } from './config.ts'
import { isAllowedPushEndpoint } from './push-hosts.ts'
import { PushGoneError, type PushSender } from './push-sender.ts'
import { createRateLimiter, type RateLimiter } from './rate-limit.ts'
import type { RelaySubscriber } from './relay-client.ts'
import type { Store } from './store.ts'

/** The payload version a device reads: `{ v: 3, c }`, with `c` empty when the sender sent no text. */
export const TRIGGER_PAYLOAD_VERSION = 3
/** A wrap dated further ahead than this is refused: clocks differ a little, not by minutes. */
const FUTURE_TOLERANCE_SEC = 120
/** Ids held in memory so a wrap that three relays send is looked up in the database once. */
const RECENT_IDS_MAX = 10_000
/** A push service that said a subscription is gone is not asked again for this long. */
const GONE_MEMORY_MS = 60 * 60 * 1000
const GONE_MEMORY_MAX = 10_000
const PRUNE_EVERY_MS = 60 * 60 * 1000
/** The pool remembers every event id of an open subscription for as long as it lives, so it is closed and reopened. */
export const RESUBSCRIBE_EVERY_MS = 60 * 60 * 1000

export type TriggerOutcome =
  | 'pushed'
  | 'not-a-trigger'
  | 'stale'
  | 'duplicate'
  | 'rate-limited'
  | 'invalid'
  | 'host-refused'
  | 'target-limited'
  | 'gone'
  | 'failed'

export type TriggerListenerDeps = {
  store: Store
  relayClient: RelaySubscriber
  sender: PushSender
  config: Config & { trigger: TriggerConfig }
  now?: () => number
  onError?: (err: unknown) => void
  /** Per-target limiter. Injectable for tests. */
  targetLimiter?: RateLimiter<string>
  resubscribeEveryMs?: number
}

// Keyed on the endpoint, not the sealed text: the server's key is public, so anyone can seal the same endpoint
// again into a different-looking target and would otherwise get a fresh limit each time.
// Normalised too, so a different spelling of the same URL (host case, :443) is the same device.
const targetKey = (endpoint: string): string =>
  createHash('sha256').update(new URL(endpoint).href).digest('hex').slice(0, 32)

export function createTriggerListener(deps: TriggerListenerDeps) {
  const {
    store,
    relayClient,
    sender,
    config,
    now = () => Date.now(),
    // Not the error itself: a push service's error carries the receiver's endpoint.
    onError = (err) => console.error('[trigger]', err instanceof Error ? err.message : String(err)),
    resubscribeEveryMs = RESUBSCRIBE_EVERY_MS,
  } = deps
  const trigger = config.trigger
  const secret = hexToBytes(trigger.secretKey)
  const serverPubkey = pushServerPubkey(secret)
  const limiter =
    deps.targetLimiter ??
    createRateLimiter<string>({ capacity: config.pushRateBurst, refillPerSec: config.pushRateRefillPerMin / 60 }, now)
  const volume = createRateLimiter<string>(
    { capacity: trigger.rateBurst, refillPerSec: trigger.rateRefillPerMin / 60 },
    now,
  )
  const recent = new Set<string>()
  const gone = new Map<string, number>()
  let subscription: { close(): void } | undefined
  let pruneTimer: ReturnType<typeof setInterval> | undefined
  let resubscribeTimer: ReturnType<typeof setInterval> | undefined

  function open(lookbackSec: number): void {
    subscription = relayClient.subscribe(
      config.relays,
      { kinds: [GIFT_WRAP_KIND], '#p': [serverPubkey], since: Math.floor(now() / 1000) - lookbackSec },
      (ev) => {
        void handle(ev).catch(onError)
      },
    )
  }

  function remember(id: string): void {
    recent.add(id)
    if (recent.size > RECENT_IDS_MAX) recent.delete(recent.values().next().value as string)
  }

  function isGone(key: string, at: number): boolean {
    const until = gone.get(key)
    if (until === undefined) return false
    if (until > at) return true
    gone.delete(key)
    return false
  }

  async function handle(ev: NostrEvent): Promise<TriggerOutcome> {
    const at = now()
    const nowSec = Math.floor(at / 1000)
    if (ev.kind !== GIFT_WRAP_KIND || !ev.tags.some((t) => t[0] === 'p' && t[1] === serverPubkey)) return 'not-a-trigger'
    if (ev.created_at < nowSec - trigger.maxAgeSec || ev.created_at > nowSec + FUTURE_TOLERANCE_SEC) return 'stale'
    if (recent.has(ev.id)) return 'duplicate'
    if (!volume.tryConsume('all', at)) return 'rate-limited'
    if (!verifyEvent(ev as Parameters<typeof verifyEvent>[0])) return 'invalid'
    // Before the first await, so a wrap that two relays deliver at once is handled once.
    remember(ev.id)

    const unseen = await store.filterUnseen([ev.id])
    if (!unseen.has(ev.id)) return 'duplicate'

    let content: string
    try {
      const rumor = nip59.unwrapEvent(ev as Parameters<typeof nip59.unwrapEvent>[0], secret)
      if (rumor.kind !== PUSH_TRIGGER_KIND) return 'invalid'
      content = rumor.content
    } catch {
      return 'invalid'
    }
    const parsed = parsePushTrigger(content)
    if (!parsed) return 'invalid'
    const material = openPushTarget(secret, parsed.target)
    if (!material) return 'invalid'
    if (!isAllowedPushEndpoint(material.endpoint, trigger.extraEndpointHosts)) return 'host-refused'
    // Only a trigger that opened is written down, so wraps of random content cost the store nothing.
    await store.markSeen([{ id: ev.id, seenAt: nowSec }])

    const key = targetKey(material.endpoint)
    if (isGone(key, at)) return 'gone'
    if (!limiter.tryConsume(key, at)) return 'target-limited'
    try {
      await sender(material, JSON.stringify({ v: TRIGGER_PAYLOAD_VERSION, c: parsed.text ?? '' }), { ttl: trigger.ttlSec })
      return 'pushed'
    } catch (err) {
      if (err instanceof PushGoneError) {
        if (gone.size >= GONE_MEMORY_MAX) gone.delete(gone.keys().next().value as string)
        gone.set(key, at + GONE_MEMORY_MS)
        limiter.delete(key)
        return 'gone'
      }
      // The status only: the error also holds the receiver's endpoint and the push service's reply.
      onError(new Error(`push failed (${(err as { statusCode?: number }).statusCode ?? 'no status'})`))
      return 'failed'
    }
  }

  return {
    handle,
    /** The server's public key: what apps are given, and where triggers are sent. */
    serverPubkey,
    start(): void {
      if (subscription) return
      open(trigger.backfillSec)
      // A new subscription asks only as far back as a trigger can still be fresh; the seen ids cover the overlap.
      resubscribeTimer = setInterval(() => {
        subscription?.close()
        open(trigger.maxAgeSec)
      }, resubscribeEveryMs)
      pruneTimer = setInterval(() => {
        void store.pruneSeen(Math.floor(now() / 1000) - config.pollLookbackSec).catch(onError)
      }, PRUNE_EVERY_MS)
    },
    stop(): void {
      subscription?.close()
      subscription = undefined
      if (pruneTimer) clearInterval(pruneTimer)
      if (resubscribeTimer) clearInterval(resubscribeTimer)
      pruneTimer = undefined
      resubscribeTimer = undefined
    },
  }
}

export type TriggerListener = ReturnType<typeof createTriggerListener>
