/**
 * [pure] Push trigger: what a sender gives the notification server to wake a friend's device.
 *
 * The sender holds the friend's sealed push target (from their contact card) and wraps it in a gift wrap
 * addressed to the server's Nostr account. The wrap is made by a key that exists for this one trigger, so the
 * server learns the target and nothing about who sent it. The wrap's time is the real time, not the two days
 * back that gift wraps usually carry: the server listens live and refuses a trigger that is not recent, so a
 * stored wrap cannot be replayed later.
 *
 * Rumor kind 14472, content `{"v":1,"t":<sealed target>,"c":<sealed text, optional>}`. `c` is for the receiving
 * device only; the server forwards it without reading it.
 */

import { finalizeEvent, generateSecretKey, nip44, nip59 } from 'nostr-tools'
import { PUSH_TARGET_BYTES } from './push-target.ts'
import type { NostrEvent } from './protocol.ts'

export const PUSH_TRIGGER_KIND = 14472
/** The most characters of sealed text a trigger may carry. A device refuses a longer one. */
export const MAX_TRIGGER_TEXT_CHARS = 1024
/** A sealed push target as standard base64 with padding. */
const SEALED_TARGET_CHARS = Math.ceil(PUSH_TARGET_BYTES / 3) * 4
/** 1,084 bytes leave one byte over in the last group: two characters, the second with its low bits clear, then `==`. */
const SEALED_TARGET = /^[A-Za-z0-9+/]{1445}[AQgw]==$/
const HEX64 = /^[0-9a-f]{64}$/
/** Sealed text is NIP-44 payload text: standard base64. Anything else is not from this app, and would only make the push larger. */
const SEALED_TEXT = /^[A-Za-z0-9+/]+={0,2}$/

export interface PushTrigger {
  /** The friend's sealed push target. */
  target: string
  /** Text sealed to the friend's notify key; the server does not read it. */
  text?: string
}

export function isSealedPushTarget(value: unknown): value is string {
  return typeof value === 'string' && value.length === SEALED_TARGET_CHARS && SEALED_TARGET.test(value)
}

function isSealedText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TRIGGER_TEXT_CHARS && SEALED_TEXT.test(value)
}

export function buildPushTrigger(trigger: PushTrigger): string {
  if (!isSealedPushTarget(trigger.target)) throw new TypeError('push trigger needs a sealed push target')
  if (trigger.text !== undefined && !isSealedText(trigger.text)) {
    throw new RangeError('push trigger text is empty, too long or not base64')
  }
  return JSON.stringify({ v: 1, t: trigger.target, ...(trigger.text !== undefined ? { c: trigger.text } : {}) })
}

/** The trigger a rumor carries, or null for anything else: the server drops it. */
export function parsePushTrigger(content: string): PushTrigger | null {
  if (typeof content !== 'string' || content.length > SEALED_TARGET_CHARS + MAX_TRIGGER_TEXT_CHARS + 128) return null
  let raw: unknown
  try {
    raw = JSON.parse(content)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (r.v !== 1 || !isSealedPushTarget(r.t)) return null
  if (r.c === undefined) return { target: r.t }
  if (!isSealedText(r.c)) return null
  return { target: r.t, text: r.c }
}

/**
 * The gift wrap to publish: made by keys that exist for this one trigger, dated now. `now` is in seconds.
 * shortcut: a wrap that reaches the relay but not the server is lost; the receiving app's own sync still gets the message.
 */
export function createPushTriggerWrap(serverPubkey: string, trigger: PushTrigger, now: number): NostrEvent {
  if (!HEX64.test(serverPubkey)) throw new TypeError('server key must be 64 hex')
  const senderKey = generateSecretKey()
  const rumor = nip59.createRumor(
    { kind: PUSH_TRIGGER_KIND, content: buildPushTrigger(trigger), created_at: now, tags: [] },
    senderKey,
  )
  const seal = nip59.createSeal(rumor, senderKey, serverPubkey)
  const wrapKey = generateSecretKey()
  const wrap = finalizeEvent(
    {
      kind: 1059,
      content: nip44.encrypt(JSON.stringify(seal), nip44.getConversationKey(wrapKey, serverPubkey)),
      created_at: now,
      tags: [['p', serverPubkey]],
    },
    wrapKey,
  )
  return wrap as unknown as NostrEvent
}
