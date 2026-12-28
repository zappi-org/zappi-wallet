/**
 * Payment requests a friend sends me. The message holds one NUT-18 payment request (creq); this
 * module decides whether it is acceptable and what is kept of it. It never touches I/O: the
 * decoder is passed in.
 */

import { Err, Ok, type Result } from './result'
import type { ParsedCashuRequest } from './input-types'
import { nprofileDecode, npubDecode } from './nostr-address'

export const PAYMENT_REQUEST_LIMITS = { content: 8192, description: 200, mints: 20 } as const

/** Control and direction-changing characters, which can make a line read differently than it is. */
const HIDDEN_CHARS = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu

export type PaymentRequestStatus = 'pending' | 'paid' | 'declined' | 'expired'

export interface IncomingPaymentRequest {
  /** `${from}:${requestId}`: one friend's request is kept once however often it arrives. */
  id: string
  /** The id inside the creq; the payment I make carries it back to them. */
  requestId: string
  from: string
  /** The creq as the friend sent it, for the pay flow to read again. */
  creq: string
  amount: number
  unit: 'sat'
  mints: string[]
  description?: string
  /** When the friend sent it (ms). */
  sentAt: number
  receivedAt: number
  expiresAt: number
  status: PaymentRequestStatus
}

export type PaymentRequestError =
  | 'too-large'
  | 'malformed'
  /** It would send the money somewhere other than to the friend who asked. */
  | 'not-from-sender'
  | 'unsupported'
  | 'expired'
  /** The sender's clock is ahead of mine: not refused for good, it may be fine later. */
  | 'not-yet'

export type ReadPaymentRequest = Pick<
  IncomingPaymentRequest,
  'requestId' | 'creq' | 'amount' | 'unit' | 'mints' | 'description'
>

/**
 * Reads a creq a friend sent. The money must go back to that friend: every transport has to be
 * Nostr and name the sender's own key, otherwise a friend could ask me to pay someone else
 * while the request shows their name.
 */
export function readPaymentRequest(
  content: unknown,
  from: string,
  decode: (creq: string) => ParsedCashuRequest,
): Result<ReadPaymentRequest, PaymentRequestError> {
  if (typeof content !== 'string') return Err('malformed')
  if (content.length > PAYMENT_REQUEST_LIMITS.content) return Err('too-large')

  let parsed: ParsedCashuRequest
  try {
    parsed = decode(content)
  } catch {
    return Err('malformed')
  }

  if (!parsed.id) return Err('malformed')
  if (!Number.isSafeInteger(parsed.amount) || (parsed.amount as number) <= 0) return Err('malformed')
  if (parsed.unit.toLowerCase() !== 'sat') return Err('unsupported')
  if (parsed.hasPostTransport || parsed.transports.length === 0) return Err('unsupported')
  // A lock names a key or a condition the friend chose; paying it would lock my money to it.
  if (parsed.nut10 || parsed.p2pkPubkey) return Err('unsupported')
  for (const transport of parsed.transports) {
    if (transport.type !== 'nostr' || pubkeyOfNostrTarget(transport.target) !== from) return Err('not-from-sender')
  }

  const description = parsed.description?.replace(HIDDEN_CHARS, '').trim().slice(0, PAYMENT_REQUEST_LIMITS.description)
  return Ok({
    requestId: parsed.id,
    creq: content,
    amount: parsed.amount as number,
    unit: 'sat',
    mints: parsed.mints.filter((m) => typeof m === 'string' && /^https?:\/\//i.test(m)).slice(0, PAYMENT_REQUEST_LIMITS.mints),
    ...(description ? { description } : {}),
  })
}

/** The key a creq pays to, from an nprofile or npub; null when it is neither. */
export function pubkeyOfNostrTarget(target: string): string | null {
  try {
    return target.startsWith('nprofile1') ? nprofileDecode(target).pubkey : npubDecode(target)
  } catch {
    return null
  }
}
