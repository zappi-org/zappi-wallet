import { sat } from '@/core/domain/amount'
import type { Transaction } from '@/core/domain/transaction'

const DESTINATION = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'
const PROVIDER = 'npub1cheapproviderqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq'
const MINT = 'https://mint.preview.example'

function payout(id: string, patch: Partial<Transaction>, metadata: Record<string, unknown>): Transaction {
  const now = Date.now()
  return {
    id,
    direction: 'send',
    method: 'swap-out',
    protocol: 'swap-out',
    amount: sat(49_453),
    accountId: MINT,
    status: 'settled',
    createdAt: now - 12 * 60_000,
    completedAt: now - 60_000,
    fee: { quoted: sat(589), effective: sat(567) },
    ...patch,
    metadata: {
      destination: DESTINATION,
      identifier: PROVIDER,
      offerId: 'offer-cheap',
      sendAmount: 50_000,
      receiveAmount: 49_453,
      ...metadata,
    },
  }
}

export interface SwapFeeCase {
  key: string
  label: string
  tx: Transaction
}

/** Fee fields as the service writes them now: serviceFee, networkFee, sweepFee, sweepFeeActual. */
const feeParts = { serviceFee: 125, networkFee: 150, sweepFee: 272 }

export const SWAP_FEE_CASES: SwapFeeCase[] = [
  {
    key: 'settled',
    label: '완료 · 실제 sweep 수수료 = 견적',
    tx: payout('p-settled', {}, { ...feeParts, sweepFeeActual: true, payoutTxId: 'f3a91c5d'.repeat(8) }),
  },
  {
    key: 'settled-bumped',
    label: '완료 · 실제 sweep 수수료가 견적보다 높음 (272 → 410)',
    tx: payout(
      'p-bumped',
      { amount: sat(49_315), fee: { quoted: sat(589), effective: sat(705) } },
      { ...feeParts, sweepFee: 410, sweepFeeActual: true, receiveAmount: 49_315, payoutTxId: 'f3a91c5d'.repeat(8) },
    ),
  },
  {
    key: 'pending',
    label: '진행 중 · sweep 수수료는 견적(예상)',
    tx: payout('p-pending', { status: 'pending', completedAt: undefined, fee: { quoted: sat(589) } }, { ...feeParts, sweepFeeActual: false }),
  },
  {
    key: 'legacy',
    label: '이전 기록 · 수수료 세부 없음',
    tx: payout('p-legacy', {}, { payoutTxId: 'f3a91c5d'.repeat(8) }),
  },
  {
    key: 'failed',
    label: '실패 · 결제 수수료만',
    tx: payout('p-failed', { status: 'failed', amount: sat(2_000), fee: { quoted: sat(589), effective: sat(5) } }, { failureReason: 'expired' }),
  },
]
