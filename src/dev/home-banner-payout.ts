import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'

export type BannerState = 'normal' | 'urgent' | 'waiting' | 'done' | 'refunded' | 'stopped' | 'none'

export function previewPayout(state: BannerState): SwapOutView {
  const now = Date.now()
  // Urgent: the reopen-by time (deadline − 30 blocks) is about an hour away.
  const estimatedAt = state === 'urgent' ? now + 30 * 600_000 + 3_600_000 : now + 8 * 3_600_000
  return {
    id: 'payout-1',
    mintUrl: 'https://mint.preview.example',
    offerId: 'offer-cheap',
    identifier: 'npub1cheapproviderqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
    destination: 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080',
    sendAmount: 50000,
    receiveAmount: 49000,
    fundingTxId: null,
    fundingConfirmations: null,
    fundingTarget: null,
    dispatchedAt: null,
    ...outcome(state),
    hasOpenPayments: false,
    deadline: { blockHeight: 300, estimatedAt },
    createdAt: now,
    updatedAt: now,
  }
}

function outcome(state: BannerState) {
  if (state === 'waiting') {
    return { stage: 'funded', phase: 'in_transit', failureReason: 'fee_too_high', payoutTxId: null } as const
  }
  if (state === 'done') {
    return { stage: 'completed', phase: 'settled', failureReason: null, payoutTxId: 'f3a91c5d7b2e4a60918c3d5e7f1a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d0e2f41' } as const
  }
  if (state === 'refunded') {
    return { stage: 'refunded', phase: 'failed', failureReason: 'expired', payoutTxId: null } as const
  }
  if (state === 'stopped') {
    return { stage: 'aborted', phase: 'failed', failureReason: 'payment_failed', payoutTxId: null } as const
  }
  return { stage: 'funded', phase: 'in_transit', failureReason: null, payoutTxId: null } as const
}
