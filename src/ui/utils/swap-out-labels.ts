import type { TFunction } from 'i18next'
import type { TranslationKey } from '@/i18n'
import { PAYOUT_LOCKTIME_SAFETY_BLOCKS, type SwapOutStage } from '@/core/domain/swap-out'
import type { SwapOutDeadline } from '@/core/ports/driven/swap-out-provider.port'
import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'

const BLOCK_INTERVAL_MS = 600_000

/** Within this long of the reopen-by time, the status chip turns into a warning. */
export const SWAP_OUT_URGENT_MS = 2 * 3_600_000

/** True once the reopen-by time is close, or already past. */
export function swapOutIsUrgent(deadline: SwapOutDeadline, now: number): boolean {
  return swapOutReopenBy(deadline) - now <= SWAP_OUT_URGENT_MS
}

/** Latest moment to reopen the app: the app will not sweep inside the safety window before the lockup expires. */
export function swapOutReopenBy(deadline: SwapOutDeadline): number {
  return deadline.estimatedAt - PAYOUT_LOCKTIME_SAFETY_BLOCKS * BLOCK_INTERVAL_MS
}

export function isSwapOutTerminalStage(stage: SwapOutStage): boolean {
  return stage === 'completed' || stage === 'refunded' || stage === 'aborted'
}

export function swapOutStageLabel(stage: SwapOutStage, t: TFunction): string {
  switch (stage) {
    case 'paying':
      return t('swapOut.stage.paying')
    case 'funded':
      return t('swapOut.stage.funded')
    case 'sweeping':
      return t('swapOut.stage.sweeping')
    case 'completed':
      return t('swapOut.stage.completed')
    case 'refunded':
      return t('swapOut.stage.refunded')
    case 'aborted':
      return t('swapOut.stage.failed')
    default:
      return t('swapOut.stage.paying')
  }
}

export function swapOutFailureLabel(reason: string, t: TFunction): string {
  switch (reason) {
    case 'prepare_failed':
      return t('swapOut.failure.prepareFailed')
    case 'interrupted_before_payment':
      return t('swapOut.failure.interrupted')
    case 'spent_by_provider':
      return t('swapOut.failure.reclaimed')
    case 'expired':
      return t('swapOut.failure.expired')
    case 'payment_failed':
      return t('swapOut.failure.paymentFailed')
    case 'fee_too_high':
      return t('swapOut.failure.feeTooHigh')
    case 'too_close_to_locktime':
      return t('swapOut.failure.nearDeadline')
    default:
      return t('swapOut.failure.unknown')
  }
}

export function visibleSwapOutFailureReason(
  stage: SwapOutStage,
  reason: string | null,
): string | null {
  if (!reason) return null
  if (stage === 'refunded' || stage === 'aborted') return reason
  if (stage === 'funded' && (reason === 'fee_too_high' || reason === 'too_close_to_locktime')) {
    return reason
  }
  return null
}

/** Three user-facing steps over the four internal stages: paying + funded read as one "preparing". */
export const SWAP_OUT_STEPS = ['preparing', 'inProgress', 'completed'] as const
export type SwapOutStep = (typeof SWAP_OUT_STEPS)[number]
export type SwapOutStepState = 'done' | 'active' | 'pending' | 'failed'

const PAYING_FAILURES = new Set(['prepare_failed', 'interrupted_before_payment', 'payment_failed'])

/** The step a running or finished stage belongs to; null for stopped stages, which depend on why they stopped. */
export function swapOutStepOfStage(stage: SwapOutStage): SwapOutStep | null {
  switch (stage) {
    case 'paying':
    case 'funded':
      return 'preparing'
    case 'sweeping':
      return 'inProgress'
    case 'completed':
      return 'completed'
    default:
      return null
  }
}

/** Which step a stopped payout got stuck on: the reason says it, a broadcast sweep overrides it. */
export function swapOutFailedStep(reason: string | null, payoutTxId: string | null): SwapOutStep {
  if (reason !== null && PAYING_FAILURES.has(reason)) return 'preparing'
  return payoutTxId ? 'inProgress' : 'preparing'
}

export function swapOutStepStates(
  stage: SwapOutStage,
  failureReason: string | null = null,
  payoutTxId: string | null = null,
): Record<SwapOutStep, SwapOutStepState> | null {
  const failed = stage === 'refunded' || stage === 'aborted'
  const step = failed ? swapOutFailedStep(failureReason, payoutTxId) : swapOutStepOfStage(stage)
  if (step === null) return null
  const current = SWAP_OUT_STEPS.indexOf(step)
  const states = {} as Record<SwapOutStep, SwapOutStepState>
  SWAP_OUT_STEPS.forEach((name, index) => {
    if (index === current) states[name] = failed ? 'failed' : stage === 'completed' ? 'done' : 'active'
    else states[name] = stage === 'completed' || index < current ? 'done' : 'pending'
  })
  return states
}

/** The wallet itself has work left until the sweep is broadcast; after that the chain does the waiting. */
export function swapOutNeedsAppOpen(stage: SwapOutStage, payoutTxId: string | null): boolean {
  if (stage === 'paying' || stage === 'funded') return true
  return stage === 'sweeping' && !payoutTxId
}

export function formatSwapOutReopenTime(at: number, locale: string): string {
  const date = new Date(at)
  const sameDay = date.toDateString() === new Date().toDateString()
  return new Intl.DateTimeFormat(locale, {
    ...(sameDay ? {} : { month: 'short', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

/** Every stage between the quote and the outcome: the chip stays up for all of them, even while only the chain is working. */
export function swapOutIsInFlight(stage: SwapOutStage): boolean {
  return stage === 'paying' || stage === 'funded' || stage === 'sweeping'
}

/** A finished payout is only worth announcing for this long. */
const RESULT_WINDOW_MS = 7 * 86_400_000

/**
 * The payout the home chip speaks for: one the app still has work on (nearest deadline first), else the
 * most recently finished one the user has not confirmed yet.
 */
export function pickSwapOutChipPayout(
  payouts: SwapOutView[],
  seen: ReadonlySet<string> = new Set(),
  now: number = Date.now(),
): SwapOutView | null {
  let live: SwapOutView | null = null
  let finished: SwapOutView | null = null
  for (const payout of payouts) {
    if (swapOutIsInFlight(payout.stage)) {
      if (live === null || payout.deadline.estimatedAt < live.deadline.estimatedAt) live = payout
      continue
    }
    if (!isSwapOutTerminalStage(payout.stage) || seen.has(payout.id)) continue
    if (now - payout.updatedAt > RESULT_WINDOW_MS) continue
    if (finished === null || payout.updatedAt > finished.updatedAt) finished = payout
  }
  return live ?? finished
}

export interface SwapOutHintInput {
  stage: SwapOutStage
  failureReason: string | null
  payoutTxId: string | null
  /** Optional so payouts saved before these fields existed still read sensibly. */
  fundingTxId?: string | null
  fundingConfirmations?: number | null
  dispatchedAt?: number | null
}

/** Funding confirmations the sweep waits for. */
export const SWAP_OUT_FUNDING_CONFIRMATIONS = 1

/** First and last bytes of a transaction id, enough to compare against an explorer. */
export function shortTxId(txId: string): string {
  return txId.length <= 14 ? txId : `${txId.slice(0, 6)}…${txId.slice(-6)}`
}

/**
 * What a running payout is waiting for, in a short form for tight rows and a long form for the progress
 * screen. Null once the payout has ended: the outcome has its own wording.
 */
export function swapOutWaitingHint(
  payout: SwapOutHintInput,
  t: TFunction,
): { short: string; long: string } | null {
  const hint = (
    name:
      | 'paying'
      | 'payingSent'
      | 'lockup'
      | 'lockupConfirmed'
      | 'feeHigh'
      | 'nearDeadline'
      | 'sweeping'
      | 'confirming',
    params?: Record<string, number>,
  ) => ({
    short: t(`swapOut.hint.${name}.short` as TranslationKey, params),
    long: t(`swapOut.hint.${name}.long` as TranslationKey, params),
  })
  switch (payout.stage) {
    case 'paying':
      return hint(payout.dispatchedAt != null ? 'payingSent' : 'paying')
    case 'funded': {
      if (payout.failureReason === 'fee_too_high') return hint('feeHigh')
      if (payout.failureReason === 'too_close_to_locktime') return hint('nearDeadline')
      const confirmed = payout.fundingConfirmations ?? 0
      if (confirmed >= SWAP_OUT_FUNDING_CONFIRMATIONS) return hint('lockupConfirmed')
      return hint('lockup', { confirmed, required: SWAP_OUT_FUNDING_CONFIRMATIONS })
    }
    case 'sweeping':
      return hint(payout.payoutTxId ? 'confirming' : 'sweeping')
    default:
      return null
  }
}
