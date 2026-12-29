/**
 * ReceiveOffer — a reusable, long-lived way to be paid (e.g. a BOLT12 offer).
 *
 * Unlike ReceiveRequest, an offer is never "fulfilled": it has no expiry and
 * every payment that arrives becomes its own receive Transaction that points
 * back here through `offerId`. The offer itself only stops being offered when
 * it is retired.
 */

export type ReceiveOfferKind = 'bolt12'
export type ReceiveOfferStatus = 'active' | 'retired'

export interface ReceiveOffer {
  readonly id: string
  readonly kind: ReceiveOfferKind
  readonly accountId: string       // mint URL
  readonly encoded: string         // the offer string handed to payers
  readonly ref: string             // mint quote id backing the offer
  readonly status: ReceiveOfferStatus
  readonly createdAt: number
  /** Payer-visible note. Offers are immutable, so a new description means a new offer. */
  readonly description?: string
}

export function createReceiveOffer(
  params: Omit<ReceiveOffer, 'status'>,
): ReceiveOffer {
  return { ...params, status: 'active' }
}

export function retireReceiveOffer(offer: ReceiveOffer): ReceiveOffer {
  return offer.status === 'retired' ? offer : { ...offer, status: 'retired' }
}

export function isActiveOffer(offer: ReceiveOffer): boolean {
  return offer.status === 'active'
}

/** Normalize so "no description" and "" reuse the same offer. */
export function normalizeOfferDescription(description?: string | null): string | undefined {
  const trimmed = description?.trim()
  return trimmed ? trimmed : undefined
}

/** Whether an existing offer can be handed out again for this request. */
export function matchesOffer(
  offer: ReceiveOffer,
  accountId: string,
  description?: string | null,
): boolean {
  return isActiveOffer(offer)
    && offer.accountId === accountId
    && offer.description === normalizeOfferDescription(description)
}
