/** Scripted fake provider for the dev-only payout preview (see swap-out-preview.tsx). */
import { useAppStore } from '@/store'
import { Err, Ok } from '@/core/domain/result'
import { SwapOutProviderUnreachableError } from '@/core/errors/swap-out'
import type {
  SwapOutOffer,
  SwapOutQuoteView,
  SwapOutUseCase,
  SwapOutView,
} from '@/core/ports/driving/swap-out.usecase'
import type { SwapOutStage } from '@/core/domain/swap-out'
import type { TransferPhase } from '@/core/domain/pending-transfer'

export type Scenario = 'success' | 'payment_failed' | 'fee_too_high' | 'refunded' | 'unreachable'
export const SCENARIOS: Scenario[] = ['success', 'payment_failed', 'fee_too_high', 'refunded', 'unreachable']

export const MINT = 'https://mint.preview.example'
export const ADDRESS = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'

const OFFERS: SwapOutOffer[] = [
  {
    offerId: 'offer-cheap',
    identifier: 'npub1cheapproviderqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
    feePercent: 0.1,
    networkFee: 300,
    payoutFeeRate: 2,
    payoutFeeEstimate: 272,
    minAmount: 20000,
    maxAmount: 1000000,
    seenAt: 1,
  },
  {
    offerId: 'offer-pricey',
    identifier: 'npub1priceyproviderzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
    feePercent: 0.5,
    networkFee: 500,
    payoutFeeRate: 2,
    payoutFeeEstimate: 272,
    minAmount: 20000,
    maxAmount: 1000000,
    seenAt: 1,
  },
]

const LOCKUP_TXID = '5c1d0e7a9b3f24681a0c5e7d9f1b3a5c7e9d1f3b5a7c9e1d3f5b7a9c1e3d5f70'
const SWEEP_TXID = 'f3a91c5d7b2e4a60918c3d5e7f1a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d0e2f41'

interface Timeline {
  stage: SwapOutStage
  phase: TransferPhase
  payoutTxId: string | null
  fundingTxId: string | null
  fundingConfirmations: number | null
  dispatchedAt: number | null
  failureReason: string | null
  hasOpenPayments: boolean
}

/** What the payout looks like `step` stage-lengths after it started. */
function timelineAt(scenario: Scenario, step: number): Timeline {
  const at = Date.now()
  const base: Timeline = {
    stage: 'paying',
    phase: 'preparing',
    payoutTxId: null,
    fundingTxId: null,
    fundingConfirmations: null,
    dispatchedAt: null,
    failureReason: null,
    hasOpenPayments: false,
  }
  const preparing: Timeline = base
  const sent: Timeline = { ...base, dispatchedAt: at, hasOpenPayments: true }
  const unconfirmed: Timeline = {
    ...sent,
    stage: 'funded',
    phase: 'in_transit',
    fundingTxId: LOCKUP_TXID,
    fundingConfirmations: 0,
  }
  const confirmed: Timeline = { ...unconfirmed, fundingConfirmations: 1 }
  if (scenario === 'payment_failed') {
    if (step < 1) return preparing
    if (step < 2) return { ...sent, stage: 'aborted', phase: 'failed', failureReason: 'payment_failed' }
    return { ...base, stage: 'aborted', phase: 'failed', failureReason: 'payment_failed', dispatchedAt: at }
  }
  if (scenario === 'refunded') {
    if (step < 1) return preparing
    if (step < 2) return sent
    if (step < 3) return unconfirmed
    return { ...base, stage: 'refunded', phase: 'failed', failureReason: 'expired', dispatchedAt: at }
  }
  if (scenario === 'fee_too_high') {
    if (step < 1) return preparing
    if (step < 2) return sent
    if (step < 3) return unconfirmed
    return { ...confirmed, failureReason: 'fee_too_high' }
  }
  if (step < 1) return preparing
  if (step < 2) return sent
  if (step < 3) return unconfirmed
  if (step < 4) return confirmed
  if (step < 5) return { ...confirmed, stage: 'sweeping', phase: 'awaiting_confirmation' }
  if (step < 6) return { ...confirmed, stage: 'sweeping', phase: 'awaiting_confirmation', payoutTxId: SWEEP_TXID }
  return { ...confirmed, stage: 'completed', phase: 'settled', payoutTxId: SWEEP_TXID, hasOpenPayments: false }
}

export function createFakeSwapOut(scenario: Scenario, speedMs: number): SwapOutUseCase {
  const started = new Map<string, { view: SwapOutView; at: number }>()
  const quotes = new Map<string, SwapOutQuoteView>()

  const viewAt = (id: string): SwapOutView | null => {
    const entry = started.get(id)
    if (!entry) return null
    const step = Math.floor((Date.now() - entry.at) / speedMs)
    const view = { ...entry.view, ...timelineAt(scenario, step), updatedAt: Date.now() }
    useAppStore.getState().setSwapOuts([view])
    return view
  }

  return {
    isEnabled: () => true,
    listOffers: async () => Ok(OFFERS),
    quote: async (params) => {
      await new Promise((resolve) => setTimeout(resolve, 600))
      const offer = OFFERS.find((candidate) => candidate.offerId === params.offerId) ?? OFFERS[0]
      const serviceFee = Math.round((params.sendAmount * offer.feePercent) / 100)
      const quote: SwapOutQuoteView = {
        quoteId: `quote-${quotes.size + 1}`,
        providerId: 'preview',
        offerId: offer.offerId,
        identifier: offer.identifier,
        destination: params.destination,
        sendAmount: params.sendAmount,
        receiveAmount: params.sendAmount - serviceFee - offer.networkFee - offer.payoutFeeEstimate,
        serviceFee,
        networkFee: offer.networkFee,
        sweepFee: offer.payoutFeeEstimate,
        limits: { minAmount: offer.minAmount, maxAmount: offer.maxAmount },
        estimatedMinutes: 10,
        expiresAt: Date.now() + 5 * 60_000,
      }
      quotes.set(quote.quoteId, quote)
      return Ok(quote)
    },
    start: async ({ quoteId, mintUrl }) => {
      await new Promise((resolve) => setTimeout(resolve, 600))
      if (scenario === 'unreachable') {
        return Err(new SwapOutProviderUnreachableError('preview: provider unreachable'))
      }
      const quote = quotes.get(quoteId)!
      const now = Date.now()
      const view: SwapOutView = {
        id: `payout-${started.size + 1}`,
        mintUrl,
        offerId: quote.offerId,
        identifier: quote.identifier,
        destination: quote.destination,
        sendAmount: quote.sendAmount,
        receiveAmount: quote.receiveAmount,
        ...timelineAt(scenario, 0),
        fundingTarget: null,
        deadline: { blockHeight: 300, estimatedAt: now + 8 * 3_600_000 },
        createdAt: now,
        updatedAt: now,
      }
      started.set(view.id, { view, at: now })
      return Ok(viewAt(view.id)!)
    },
    resumeAll: async () => {},
    get: async (id) => viewAt(id),
    listActive: async () => [],
    listRecent: async () => [],
    inFlightAmount: async () => 0,
  }
}

