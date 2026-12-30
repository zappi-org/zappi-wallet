/**
 * What a push notification says, sealed so only the receiver can read it and only the real sender could
 * have written it.
 *
 * The sender mixes their own key with the receiver's notify key (NIP-44), so a blob opens only for a pair
 * of keys that belong together. The receiver tries the friends it has: the one whose key opens it is the
 * sender. The name shown comes from that key, never from the text, so another friend, who holds the same
 * public notify key, cannot write a notification in someone else's name.
 */

import { bytesToHex } from '@noble/hashes/utils.js'
import { decrypt, encrypt, getConversationKey } from './nostr-crypto'

/** A blob that cannot be a notification this app wrote; checked before any key work. */
const MAX_BLOB_CHARS = 1024
/** shortcut: the first friends in the list are tried, a later one gets the generic text; rank by recent contact if anyone has more. */
export const MAX_FRIENDS_TRIED = 200
/** A push can wait on a phone that is off (the service keeps it a day); older than that is a replay. */
export const PUSH_CONTENT_MAX_AGE_MS = 24 * 60 * 60 * 1000
const FUTURE_TOLERANCE_MS = 10 * 60 * 1000
const MAX_SATS = 21_000_000 * 100_000_000

/** v1: a payment of this many sats arrived. */
export interface PushContent {
  sats: number
}

export interface OpenedPushContent {
  /** The friend whose key opened it: the sender. */
  from: string
  content: PushContent
  /** Random per blob, so the service worker can drop one it has shown already. */
  id: string
  at: number
}

const isSats = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= MAX_SATS

export function sealPushContent(
  senderSecretHex: string,
  receiverNotifyPub: string,
  content: PushContent,
  now: number,
): string {
  if (!isSats(content.sats)) throw new RangeError('push content needs a whole number of sats')
  const id = bytesToHex(crypto.getRandomValues(new Uint8Array(8)))
  const plain = JSON.stringify({ v: 1, t: now, i: id, a: content.sats })
  return encrypt(plain, getConversationKey(senderSecretHex, receiverNotifyPub))
}

/** The sender and content of a blob, or null for anything this device cannot vouch for. */
export function openPushContent(
  notifySecretHex: string,
  friendPubs: readonly string[],
  blob: string,
  now: number,
): OpenedPushContent | null {
  if (typeof blob !== 'string' || blob.length === 0 || blob.length > MAX_BLOB_CHARS) return null
  for (const friend of friendPubs.slice(0, MAX_FRIENDS_TRIED)) {
    let plain: string
    try {
      plain = decrypt(blob, getConversationKey(notifySecretHex, friend))
    } catch {
      continue
    }
    return read(plain, friend, now)
  }
  return null
}

function read(plain: string, from: string, now: number): OpenedPushContent | null {
  let raw: unknown
  try {
    raw = JSON.parse(plain)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (r.v !== 1 || !isSats(r.a)) return null
  if (typeof r.t !== 'number' || !Number.isSafeInteger(r.t)) return null
  if (r.t < now - PUSH_CONTENT_MAX_AGE_MS || r.t > now + FUTURE_TOLERANCE_MS) return null
  if (typeof r.i !== 'string' || !/^[0-9a-f]{16}$/.test(r.i)) return null
  return { from, content: { sats: r.a }, id: r.i, at: r.t }
}
