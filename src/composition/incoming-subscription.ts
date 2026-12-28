/**
 * Incoming gift-wrap subscription — one relay subscription, many handlers.
 *
 * The subscription used to live inside EcashTokenReceiver, which only understands ecash tokens.
 * Owning it here lets other message kinds get their own small handler. The router decides who
 * handles a message; a message nobody recognises goes to the fallback, which records it as seen.
 */

import type { NostrGateway, UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { IncomingContext } from '@/core/ports/driven/incoming-message-sink.port'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import { giftwrapCursorKey } from '@/core/domain/giftwrap-cursor'
import { incrementNetCounter } from '@/adapters/telemetry/net-counters'

/**
 * Handlers must be idempotent: the cursor window and relay overlap redeliver the same event, and
 * `seen` events (unrecognised) are offered again on every live replay. Recovery sync routes the
 * messages it cannot parse as a token through here too, and re-reads its window on every sync.
 */
export interface IncomingMessageHandler {
  matches(msg: UnwrappedMessage): boolean
  handle(msg: UnwrappedMessage, ctx: IncomingContext): Promise<void>
}

export interface IncomingSubscription {
  start(recipientPubkey: string): void
  stop(): void
  /** Opens the subscriptions again with the keys as they are now. Nothing happens while stopped. */
  refresh(): void
}

/** First matching handler wins; anything unmatched goes to `fallback` (the ecash receiver). */
export function createIncomingRouter(
  handlers: readonly IncomingMessageHandler[],
  fallback: (msg: UnwrappedMessage, ctx: IncomingContext) => Promise<void>,
): (msg: UnwrappedMessage, ctx: IncomingContext) => Promise<void> {
  // async: a synchronous throw from matches/handle must become a rejection the subscription catches.
  return async (msg, ctx) => {
    const handler = handlers.find((h) => h.matches(msg))
    return handler ? handler.handle(msg, ctx) : fallback(msg, ctx)
  }
}

/**
 * Fallback for a message no handler recognised: record it as `seen` (not processed, so a handler
 * added later can still take it). Never overwrites an existing real result — the store is a
 * put-by-id table, so a blind write would downgrade success/skipped/pending/failed to seen.
 */
export function createSeenFallback(
  store: Pick<ProcessedStore, 'findById' | 'save'>,
): (msg: UnwrappedMessage) => Promise<void> {
  return async (msg) => {
    const existing = await store.findById(msg.eventId)
    if (existing && existing.result !== 'seen') return
    console.log('[IncomingSubscription] Unrecognised message, seen:', msg.eventId.substring(0, 8))
    await store.save({ externalId: msg.eventId, processedAt: Date.now(), result: 'seen' })
  }
}

export function createIncomingSubscription(deps: {
  gateway: Pick<NostrGateway, 'subscribeGiftWraps'>
  route: (msg: UnwrappedMessage, ctx: IncomingContext) => Promise<void>
  /**
   * Persistent relay set used to decide all-EOSE (full-sync). A configured value, not a
   * connection snapshot — a down relay must keep holding the cursor so nothing is lost.
   */
  getPersistentRelays: () => string[]
  /**
   * Keys to listen on besides the wallet's own: the receive key friends were told. Each has its own
   * relay subscription and cursor, and its messages go through the same router.
   */
  getExtraRecipients?: () => { pubkey: string; secret: string; unlessBlocked?: boolean }[]
  /** For keys marked `unlessBlocked`. Without it, or when it fails, nothing on such a key is accepted. */
  isBlocked?: (pubkey: string) => Promise<boolean>
}): IncomingSubscription {
  let unsubscribes: (() => void)[] = []
  let started = false
  let wallet = ''

  const listen = (recipientPubkey: string, recipientSecret?: string, unlessBlocked = false): (() => void) =>
    deps.gateway.subscribeGiftWraps(
      // Cursor window — shrinks each (re)subscription's full-history replay to a
      // lastFullSync − Ω window. Ignored when the gateway has no store injected.
      {
        recipientPubkey,
        ...(recipientSecret ? { recipientSecret } : {}),
        cursor: {
          key: giftwrapCursorKey(recipientPubkey),
          fullSyncTargets: deps.getPersistentRelays(),
        },
      },
      async (msg) => {
        // Instrumentation: deduped-to-received measures replay waste for every live message,
        // whichever handler ends up taking it.
        incrementNetCounter('giftwrap_events_received')
        // A key I stopped telling friends about: nobody I blocked may write to it. Anyone else is let through
        // as on my npub, since a friend I removed or one who has not heard of the new key still writes here.
        if (unlessBlocked && (!deps.isBlocked || (await deps.isBlocked(msg.sender).catch(() => true)))) return
        await deps.route(msg, { source: 'live' }).catch((err) => {
          console.warn('[IncomingSubscription] Failed to process giftwrap:', err)
        })
      },
    )

  return {
    start(recipientPubkey) {
      if (started) return
      started = true
      wallet = recipientPubkey
      unsubscribes = [
        listen(recipientPubkey),
        ...(deps.getExtraRecipients?.() ?? []).map((r) => listen(r.pubkey, r.secret, r.unlessBlocked)),
      ]
      console.log('[IncomingSubscription] Started')
    },
    refresh() {
      if (!started) return
      this.stop()
      this.start(wallet)
    },
    stop() {
      if (!started) return
      started = false
      for (const unsubscribe of unsubscribes) unsubscribe()
      unsubscribes = []
      console.log('[IncomingSubscription] Stopped')
    },
  }
}
