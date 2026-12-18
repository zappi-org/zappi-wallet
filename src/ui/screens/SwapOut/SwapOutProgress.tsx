import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, Check, X } from 'lucide-react'
import { Modal } from '@/ui/components/common/Modal'
import { Button } from '@/ui/components/common/Button'
import { useFormatSats } from '@/utils/format'
import { useAppStore } from '@/store'
import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'
import { selectSwapOutById } from '@/store/selectors'
import {
  SWAP_OUT_STEPS,
  swapOutFailureLabel,
  swapOutNeedsAppOpen,
  formatSwapOutReopenTime,
  swapOutReopenBy,
  swapOutStepStates,
  shortTxId,
  swapOutWaitingHint,
  isSwapOutTerminalStage,
  visibleSwapOutFailureReason,
  type SwapOutStep,
  type SwapOutStepState,
} from '@/ui/utils/swap-out-labels'
import { cn } from '@/ui/lib/utils'
import { TxExplorerLink } from '@/ui/components/common/TxExplorerLink'

function StepMark({ state }: { state: SwapOutStepState }) {
  if (state === 'done') {
    return (
      <span className="w-6 h-6 rounded-full bg-brand text-white flex items-center justify-center">
        <Check className="w-3.5 h-3.5" strokeWidth={3} />
      </span>
    )
  }
  if (state === 'failed') {
    return (
      <span className="w-6 h-6 rounded-full bg-accent-danger text-white flex items-center justify-center">
        <X className="w-3.5 h-3.5" strokeWidth={3} />
      </span>
    )
  }
  if (state === 'active') {
    return (
      <span className="w-6 h-6 rounded-full border-2 border-brand flex items-center justify-center">
        <span className="w-3 h-3 rounded-full border-2 border-brand border-t-transparent animate-spin" />
      </span>
    )
  }
  return <span className="w-6 h-6 rounded-full border-2 border-foreground/15" />
}

function StepTx({ txId, testId }: { txId: string; testId: string }) {
  return (
    <span className="flex items-center">
      <span className="text-caption font-mono text-foreground-muted" data-testid={testId}>
        {shortTxId(txId)}
      </span>
      <span className="-my-2 -ml-1">
        <TxExplorerLink txid={txId} />
      </span>
    </span>
  )
}

function SwapOutStepper({
  states,
  hint,
  fundingTxId,
  payoutTxId,
}: {
  states: Record<SwapOutStep, SwapOutStepState>
  hint: string | null
  fundingTxId: string | null
  payoutTxId: string | null
}) {
  const { t } = useTranslation()
  return (
    <ol className="flex flex-col">
      {SWAP_OUT_STEPS.map((step, index) => {
        const state = states[step]
        const last = index === SWAP_OUT_STEPS.length - 1
        return (
          <li
            key={step}
            data-testid={`swap-out-step-${step}`}
            data-state={state}
            className="flex gap-3"
          >
            <div className="flex flex-col items-center">
              <StepMark state={state} />
              {!last && (
                <span
                  className={cn(
                    'w-0.5 flex-1 min-h-6 my-1',
                    state === 'done' ? 'bg-brand' : 'bg-foreground/10',
                  )}
                />
              )}
            </div>
            <div className={cn('flex flex-col pb-4', last && 'pb-0')}>
              <span
                className={cn(
                  'text-body',
                  state === 'pending' ? 'text-foreground-muted' : 'font-semibold text-foreground',
                  state === 'failed' && 'text-accent-danger',
                )}
              >
                {t(`swapOut.step.${step}`)}
              </span>
              {state === 'failed' && (
                <span className="text-label text-foreground-muted">{t('swapOut.stepFailed')}</span>
              )}
              {state === 'active' && step !== 'completed' && hint && (
                <span className="text-label text-foreground-muted" data-testid="swap-out-step-hint">
                  {hint}
                </span>
              )}
              {step === 'preparing' && fundingTxId && state !== 'pending' && (
                <StepTx txId={fundingTxId} testId="swap-out-step-tx" />
              )}
              {step === 'inProgress' && payoutTxId && state !== 'pending' && (
                <StepTx txId={payoutTxId} testId="swap-out-step-payout-tx" />
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

export function SwapOutProgressView({
  payout,
  onClose,
}: {
  payout: SwapOutView
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const formatSats = useFormatSats()
  const addToast = useAppStore((state) => state.addToast)
  const [copied, setCopied] = useState(false)
  // A running payout's wait reason lives in the step hint; only an ended payout gets the separate line.
  const hint = swapOutWaitingHint(payout, t)
  const failureReason = isSwapOutTerminalStage(payout.stage)
    ? visibleSwapOutFailureReason(payout.stage, payout.failureReason)
    : null
  const stepStates = swapOutStepStates(payout.stage, payout.failureReason, payout.payoutTxId)
  const stopped = payout.stage === 'refunded' || payout.stage === 'aborted'

  const copyTxId = useCallback(async () => {
    if (!payout.payoutTxId) return
    try {
      await navigator.clipboard.writeText(payout.payoutTxId)
      setCopied(true)
      addToast({ type: 'success', message: t('common.copied'), duration: 2000 })
    } catch {
      addToast({ type: 'error', message: t('errors.clipboardError'), duration: 2000 })
    }
  }, [payout.payoutTxId, addToast, t])

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-center text-center gap-2 py-4">
        <span className="text-title font-bold text-foreground">
          {formatSats(payout.receiveAmount)}
        </span>
        <span className="text-label text-foreground-muted break-all">{payout.destination}</span>
      </div>

      {stepStates && <SwapOutStepper states={stepStates} hint={hint?.long ?? null} fundingTxId={payout.fundingTxId} payoutTxId={payout.payoutTxId} />}

      {payout.payoutTxId && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-foreground/[0.04] px-3 py-2.5">
          <span className="text-label text-foreground-muted truncate">{payout.payoutTxId}</span>
          <TxExplorerLink txid={payout.payoutTxId} />
          <button
            type="button"
            onClick={copyTxId}
            aria-label={t('swapOut.copyTx')}
            className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-foreground-muted hover:bg-foreground/[0.06]"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          </button>
        </div>
      )}

      {failureReason && (
        <p className="text-label text-foreground-muted text-center" data-testid="swap-out-failure">
          {swapOutFailureLabel(failureReason, t)}
        </p>
      )}

      {swapOutNeedsAppOpen(payout.stage, payout.payoutTxId) && (
        <p className="text-label text-foreground-muted text-center" data-testid="swap-out-keep-open">
          {t('swapOut.keepOpen', { time: formatSwapOutReopenTime(swapOutReopenBy(payout.deadline), i18n.language) })}
        </p>
      )}

      {stopped && (
        <p className="text-label text-foreground text-center" data-testid="swap-out-refund">
          {payout.hasOpenPayments ? t('swapOut.refund.pending') : t('swapOut.refund.done')}
        </p>
      )}

      <Button variant="secondary" onClick={onClose}>
        {t('common.close')}
      </Button>
    </div>
  )
}

export function SwapOutProgressModal({
  payoutId,
  onClose,
}: {
  payoutId: string | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const payout = useAppStore(useMemo(() => selectSwapOutById(payoutId), [payoutId]))
  return (
    <Modal
      isOpen={payout !== null}
      onClose={onClose}
      title={t('swapOut.title')}
      testId="swap-out-progress"
    >
      {payout && <SwapOutProgressView payout={payout} onClose={onClose} />}
    </Modal>
  )
}
