/**
 * Payment Routing Domain Types & Pure Functions
 *
 * Route selection algorithm and types.
 * No external dependencies — pure domain logic.
 */

import type { ValidatedData, ParsedCashuRequest, LnurlPayParams } from './input-types'
import { mintUrlKey } from './mint-url'

// ─── Route Constants (as const for single source of truth) ───

export const PaymentRoute = {
  CANNOT_SEND: 0,
  /** #1 — same mint token transfer via NUT-18 transport (~2 sat) */
  TOKEN_TRANSFER: 1,
  /** #2 — same mint LN internal settle (~1 sat) */
  LN_INTERNAL: 2,
  /** #3 — cross mint LN payment (~4 sat) */
  LN_CROSS_MINT: 3,
  /** #4 — cross mint: melt→mint on target + send token via DM (~5 sat) */
  MINT_AND_DM: 4,
  /** #5 — direct bolt11 melt payment (~4 sat) */
  MELT_TO_LN: 5,
  /** #6 — own mint token send, creq has no m field (~2 sat) */
  OWN_MINT_TOKEN: 6,
  /** #7 — direct onchain payment to a bitcoin address */
  ONCHAIN: 7,
} as const

export type PaymentRoute = (typeof PaymentRoute)[keyof typeof PaymentRoute]

export const ROUTE_LABELS: Record<PaymentRoute, string> = {
  [PaymentRoute.CANNOT_SEND]: 'Cannot send',
  [PaymentRoute.TOKEN_TRANSFER]: 'Token transfer',
  [PaymentRoute.LN_INTERNAL]: 'Lightning (internal)',
  [PaymentRoute.LN_CROSS_MINT]: 'Lightning (cross-mint)',
  [PaymentRoute.MINT_AND_DM]: 'Mint + DM',
  [PaymentRoute.MELT_TO_LN]: 'Lightning',
  [PaymentRoute.OWN_MINT_TOKEN]: 'eCash token',
  [PaymentRoute.ONCHAIN]: 'Onchain',
}

// ─── Route Input/Output Types ───

export interface RouteSelection {
  route: PaymentRoute
  amount: number
  sourceMintUrl: string
  targetMintUrl?: string
  invoice?: string
  estimatedFee: number
  reason: string
}

export interface RouteInput {
  validatedData: ValidatedData
  senderMints: Record<string, number>
  amount: number
  privacyMode: boolean
  lightningInvoice?: string
}

export interface FeeEstimate {
  fee: number
  totalNeeded: number
  /** Spendable balance read only after fee-estimation cleanup has completed. */
  availableBalance: number
}

export interface RouteContext {
  parsedCreq?: ParsedCashuRequest
  /** Already-resolved pay parameters let quoting and execution share one invoice. */
  lnurlPayParams?: LnurlPayParams
  nostrPrivkey?: string
  relays?: string[]
  memo?: string
  addressOrInvoice?: string
  drain?: boolean
  outgoingTransport?: unknown
}

export interface RouteExecutionResult {
  /**
   * 'in_transit' = the payment left the wallet but the mint has not confirmed
   * settlement yet (slow LN route). It is NOT a failure: retrying would prepare
   * a second melt for the same invoice — a double-pay. The pending-transfer
   * poller settles or fails it later.
   */
  status: 'settled' | 'in_transit' | 'failed'
  amount: number
  /** Best-known fee — may still be the reserve when the mint never reported an effective fee. */
  fee: number
  /** Actual charged fee, present only when the mint reported it — safe to label as final. */
  effectiveFee?: number
  sourceMintUrl: string
  targetMintUrl?: string
  transactionId: string
  token?: string
  transportUsed?: 'nostr' | 'post' | 'none'
}

// ─── Pure Functions ───

/**
 * Selects the optimal payment route from a URI + sender context.
 * No side effects — fully unit-testable.
 */
export function selectRoute(input: RouteInput): PaymentRoute {
  const { validatedData, senderMints, privacyMode, lightningInvoice } = input
  const senderMintUrls = Object.keys(senderMints).filter((m) => senderMints[m] > 0)

  // Non-creq paths
  if (validatedData.type === 'onchain') {
    return PaymentRoute.ONCHAIN
  }

  if (
    validatedData.type === 'bolt11' ||
    validatedData.type === 'email-address' ||
    validatedData.type === 'lnurl-pay'
  ) {
    return PaymentRoute.MELT_TO_LN
  }

  if (validatedData.type === 'my-wallet') {
    return PaymentRoute.LN_CROSS_MINT
  }

  // creq path
  if (validatedData.type !== 'cashu-request') {
    return PaymentRoute.CANNOT_SEND
  }

  const { parsed } = validatedData
  const hasMints = parsed.mints.length > 0
  const hasLn = !!lightningInvoice || !!parsed.lightningInvoice

  if (hasMints) {
    const commonMints = findCommonMints(senderMintUrls, parsed.mints)

    if (commonMints.length > 0) {
      if (privacyMode) return PaymentRoute.TOKEN_TRANSFER
      if (hasLn) return PaymentRoute.LN_INTERNAL
      return PaymentRoute.TOKEN_TRANSFER
    } else {
      if (parsed.sameMintOnly) return PaymentRoute.CANNOT_SEND
      if (privacyMode) return PaymentRoute.MINT_AND_DM
      if (hasLn) return PaymentRoute.LN_CROSS_MINT
      return PaymentRoute.MINT_AND_DM
    }
  } else {
    if (privacyMode) return PaymentRoute.OWN_MINT_TOKEN
    if (hasLn) return PaymentRoute.MELT_TO_LN
    return PaymentRoute.OWN_MINT_TOKEN
  }
}

/**
 * Whether quoting a route needs a bolt11 the caller has to resolve first.
 *
 * Mirrors the fee estimator's per-route requirements: only the melt routes quote
 * from a supplied invoice. Cross-mint routes mint their own quote on the target
 * mint, and a my-wallet transfer has no external invoice to resolve at all —
 * demanding one there strands the transfer with an unavailable fee.
 */
export function routeNeedsCallerInvoice(route: PaymentRoute): boolean {
  return route === PaymentRoute.LN_INTERNAL || route === PaymentRoute.MELT_TO_LN
}

/**
 * Selects the optimal source mint for a route.
 * Best-fit: smallest balance >= amount
 */
export function selectSourceMint(
  route: PaymentRoute,
  senderMints: Record<string, number>,
  amount: number,
  commonMints?: string[],
): string | null {
  if (
    (route === PaymentRoute.TOKEN_TRANSFER || route === PaymentRoute.LN_INTERNAL) &&
    commonMints &&
    commonMints.length > 0
  ) {
    return bestFitMint(senderMints, amount, commonMints)
  }
  return bestFitMint(senderMints, amount)
}

/**
 * sender mints ∩ receiver mints
 */
export function findCommonMints(senderMints: string[], receiverMints: string[]): string[] {
  // Compare via the domain canonical (mintUrlKey) so that :443 / case / omitted-protocol
  // variants of the same mint aren't judged "no common mint" and downgraded to a
  // high-fee route. Return the sender-side originals to stay consistent with
  // bestFitMint's raw byMint lookup.
  const receiverSet = new Set(receiverMints.map(mintUrlKey))
  return senderMints.filter((m) => receiverSet.has(mintUrlKey(m)))
}

// ─── Internal Helpers ───

function bestFitMint(
  mints: Record<string, number>,
  amount: number,
  candidates?: string[],
): string | null {
  const pool = candidates ? candidates.filter((m) => m in mints) : Object.keys(mints)

  const sufficient = pool.filter((m) => mints[m] >= amount).sort((a, b) => mints[a] - mints[b])

  if (sufficient.length > 0) return sufficient[0]

  const fallback = [...pool].sort((a, b) => mints[b] - mints[a])
  return fallback[0] || null
}
