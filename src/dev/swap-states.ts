import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'

const LOCKUP = '5c1d0e7a9b3f24681a0c5e7d9f1b3a5c7e9d1f3b5a7c9e1d3f5b7a9c1e3d5f70'
const SWEEP = 'f3a91c5d7b2e4a60918c3d5e7f1a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d0e2f41'

export interface SwapState {
  key: string
  label: string
  patch: Partial<SwapOutView>
}

const sent = { dispatchedAt: 1, hasOpenPayments: true }
const unconfirmed = { ...sent, fundingTxId: LOCKUP, fundingConfirmations: 0 }
const confirmed = { ...sent, fundingTxId: LOCKUP, fundingConfirmations: 1 }

/** Every state a payout can be seen in, for the dev gallery (?preview=swap-states). */
export const SWAP_STATES: SwapState[] = [
  { key: 'paying-preparing', label: '1 결제 · 전송 중', patch: { stage: 'paying', phase: 'preparing' } },
  { key: 'paying-sent', label: '1 결제 · 보냄, 락업 대기', patch: { stage: 'paying', phase: 'submitted', ...sent } },
  { key: 'funded-unconfirmed', label: '2 락업 · 미확정 0/1', patch: { stage: 'funded', phase: 'in_transit', ...unconfirmed } },
  { key: 'funded-confirmed', label: '2 락업 · 확정, 전송 준비', patch: { stage: 'funded', phase: 'in_transit', ...confirmed } },
  { key: 'funded-fee-high', label: '2 락업 · 수수료 높음', patch: { stage: 'funded', phase: 'in_transit', ...confirmed, failureReason: 'fee_too_high' } },
  { key: 'funded-near-deadline', label: '2 락업 · 마감 임박', patch: { stage: 'funded', phase: 'in_transit', ...confirmed, failureReason: 'too_close_to_locktime' } },
  { key: 'sweeping-building', label: '3 전송 · 트랜잭션 만드는 중', patch: { stage: 'sweeping', phase: 'awaiting_confirmation', ...confirmed } },
  { key: 'sweeping-sent', label: '3 전송 · 보냄, 블록 대기', patch: { stage: 'sweeping', phase: 'awaiting_confirmation', ...confirmed, payoutTxId: SWEEP } },
  { key: 'completed', label: '4 완료', patch: { stage: 'completed', phase: 'settled', ...confirmed, payoutTxId: SWEEP, hasOpenPayments: false } },
  { key: 'refunded', label: '종료 · 환불(마감 초과)', patch: { stage: 'refunded', phase: 'failed', dispatchedAt: 1, failureReason: 'expired' } },
  { key: 'aborted', label: '종료 · 결제 실패', patch: { stage: 'aborted', phase: 'failed', dispatchedAt: 1, failureReason: 'payment_failed' } },
]

export function swapStateView(patch: Partial<SwapOutView>): SwapOutView {
  const now = Date.now()
  return {
    id: 'payout-1',
    mintUrl: 'https://mint.preview.example',
    offerId: 'offer-cheap',
    identifier: 'npub1cheapproviderqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
    destination: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080',
    sendAmount: 50000,
    receiveAmount: 49000,
    stage: 'paying',
    phase: 'preparing',
    payoutTxId: null,
    fundingTxId: null,
    fundingConfirmations: null,
    fundingTarget: null,
    dispatchedAt: null,
    failureReason: null,
    hasOpenPayments: false,
    deadline: { blockHeight: 300, estimatedAt: now + 8 * 3_600_000 },
    createdAt: now,
    updatedAt: now,
    ...patch,
  }
}
