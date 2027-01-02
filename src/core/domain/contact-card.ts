/**
 * Contact card — what a friend tells me about how to pay them (kind 14471).
 *
 * Pure. The card arrives as JSON inside a gift wrap from someone I may not trust fully, so
 * `parseContactCard` checks every field and rejects anything out of shape; unknown extra
 * fields are ignored so a later version can add some. `seq` is the sender's clock in ms:
 * of two cards from one friend the higher `seq` wins, so an old card replayed after a
 * restore cannot bring back stale details.
 */

import { mintUrlKey, normalizeMintUrl } from './mint-url'
import { RELATION_FUTURE_TOLERANCE_MS } from './relation'
import { Err, Ok, type Result } from './result'

export const CARD_VERSION = 1

export const CARD_LIMITS = { content: 8192, mints: 20, relays: 10 } as const

/** How long my own card claims to be good for (90 days). */
export const CARD_TTL_MS = 90 * 24 * 60 * 60 * 1000

export interface ContactCard {
  version: typeof CARD_VERSION
  /** When the card was made, in ms. Higher replaces lower. */
  seq: number
  /** After this time (ms) the card is no longer worth using. */
  expiresAt: number
  mints: string[]
  preferredMint?: string
  relays: string[]
  /** Pseudonymous receive key (64 hex) friends send to instead of my npub. */
  inboxPub?: string
  /**
   * Public key (64 hex) a friend seals push text to, so a notification can name who paid and how much.
   * A hint like `pushTarget`: a malformed one is dropped from the card rather than failing it.
   */
  notifyPub?: string
  /**
   * My push subscription sealed to the notification server (base64, 1,084 bytes): a friend carries it
   * so the server can wake my device, and cannot read it. Push is a hint, so a malformed one is
   * dropped from the card rather than failing it.
   */
  pushTarget?: string
}

/** A friend's card as held on this device. */
export interface StoredFriendCard {
  pubkey: string
  card: ContactCard
  receivedAt: number
}

/** `newer-version`: made by a newer app; kept unread so an updated app can take it later. */
export type CardError = 'too-large' | 'malformed' | 'newer-version' | 'expired' | 'invalid-field'

const HEX64 = /^[0-9a-f]{64}$/
/** 1,084 bytes as standard base64 with padding; the last data character carries 2 bits, so only A, Q, g, w. */
const PUSH_TARGET = /^[A-Za-z0-9+/]{1445}[AQgw]==$/

/**
 * My card from the mints and relays I use. Anything a friend's reader would reject (an http
 * mint, a ws relay) is left out rather than sent, and the lists are cut to the limits.

 * `inboxPub` and `notifyPub` are offered only when given, and only if they are keys (64 hex).
 */
export function buildContactCard(
  source: { mints: string[]; relays: string[]; inboxPub?: string; notifyPub?: string; pushTarget?: string },
  now: number,
): ContactCard {
  const card: ContactCard = {
    version: CARD_VERSION,
    seq: now,
    expiresAt: now + CARD_TTL_MS,
    mints: readLenient(source.mints, readMint, mintUrlKey).slice(0, CARD_LIMITS.mints),
    relays: readLenient(source.relays, readRelay, (r) => r.toLowerCase()).slice(0, CARD_LIMITS.relays),
    ...(source.inboxPub && HEX64.test(source.inboxPub) ? { inboxPub: source.inboxPub } : {}),
    ...(source.notifyPub && HEX64.test(source.notifyPub) ? { notifyPub: source.notifyPub } : {}),
  }
  if (source.pushTarget !== undefined && PUSH_TARGET.test(source.pushTarget)) {
    // A friend rejects a card over the limit whole, so the push hint is the first thing to give up.
    const withPush = { ...card, pushTarget: source.pushTarget }
    if (serializeContactCard(withPush).length <= CARD_LIMITS.content) return withPush
  }
  return card
}

export function serializeContactCard(card: ContactCard): string {
  return JSON.stringify(card)
}

export function parseContactCard(content: string, now: number): Result<ContactCard, CardError> {
  // Callers pass a string, but it comes off the wire: an array would slip past the length check.
  if (typeof content !== 'string') return Err('malformed')
  if (content.length > CARD_LIMITS.content) return Err('too-large')
  let raw: unknown
  try {
    raw = JSON.parse(content)
  } catch {
    return Err('malformed')
  }
  if (!isRecord(raw)) return Err('malformed')
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) return Err('malformed')
  if (raw.version > CARD_VERSION) return Err('newer-version')

  if (!isTime(raw.seq) || !isTime(raw.expiresAt)) return Err('invalid-field')
  if (raw.expiresAt <= now) return Err('expired')
  // A far-future seq would outrank every later card from this friend.
  if (raw.seq > now + RELATION_FUTURE_TOLERANCE_MS) return Err('invalid-field')

  const mints = readList(raw.mints, CARD_LIMITS.mints, readMint, mintUrlKey)
  const relays = readList(raw.relays, CARD_LIMITS.relays, readRelay, (r) => r.toLowerCase())
  if (!mints || !relays) return Err('invalid-field')

  let preferredMint: string | undefined
  if (raw.preferredMint !== undefined) {
    preferredMint = readMint(raw.preferredMint) ?? undefined
    if (!preferredMint) return Err('invalid-field')
  }
  let inboxPub: string | undefined
  if (raw.inboxPub !== undefined) {
    if (typeof raw.inboxPub !== 'string' || !HEX64.test(raw.inboxPub)) return Err('invalid-field')
    inboxPub = raw.inboxPub
  }

  return Ok({
    version: CARD_VERSION,
    seq: raw.seq,
    expiresAt: raw.expiresAt,
    mints,
    ...(preferredMint ? { preferredMint } : {}),
    relays,
    ...(inboxPub ? { inboxPub } : {}),
    ...(typeof raw.notifyPub === 'string' && HEX64.test(raw.notifyPub) ? { notifyPub: raw.notifyPub } : {}),
    ...(typeof raw.pushTarget === 'string' && PUSH_TARGET.test(raw.pushTarget) ? { pushTarget: raw.pushTarget } : {}),
  })
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isTime(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0
}

/** shortcut: https only, so a local http mint is not accepted from a card, upgrade if dev mints must work. */
function readMint(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const url = normalizeMintUrl(v)
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname !== '' ? url : null
  } catch {
    return null
  }
}

export function readRelay(v: unknown): string | null {
  if (typeof v !== 'string') return null
  try {
    const parsed = new URL(v.trim())
    return parsed.protocol === 'wss:' && parsed.hostname !== '' ? v.trim().replace(/\/+$/, '') : null
  } catch {
    return null
  }
}

/** Keeps the items that are valid and drops the rest and the duplicates. */
function readLenient(
  items: unknown[],
  read: (item: unknown) => string | null,
  key: (item: string) => string,
): string[] {
  const out = new Map<string, string>()
  for (const item of items) {
    const ok = read(item)
    if (ok && !out.has(key(ok))) out.set(key(ok), ok)
  }
  return [...out.values()]
}

/** Every item must be valid; duplicates (by `key`) are dropped. Null when not a list, too long or any item is bad. */
function readList(
  v: unknown,
  max: number,
  read: (item: unknown) => string | null,
  key: (item: string) => string,
): string[] | null {
  if (!Array.isArray(v) || v.length > max) return null
  const out = new Map<string, string>()
  for (const item of v) {
    const ok = read(item)
    if (!ok) return null
    if (!out.has(key(ok))) out.set(key(ok), ok)
  }
  return [...out.values()]
}
