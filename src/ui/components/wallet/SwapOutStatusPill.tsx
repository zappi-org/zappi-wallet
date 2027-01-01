import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Ban, Check, Hourglass, TriangleAlert, Undo2, X } from 'lucide-react'
import { Button } from '@/ui/components/common/Button'
import { useFormatSats } from '@/utils/format'
import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'
import {
  SWAP_OUT_STEPS,
  formatSwapOutReopenTime,
  isSwapOutTerminalStage,
  swapOutFailureLabel,
  swapOutIsUrgent,
  swapOutNeedsAppOpen,
  swapOutReopenBy,
  swapOutStageLabel,
  swapOutStepStates,
  swapOutWaitingHint,
  visibleSwapOutFailureReason,
} from '@/ui/utils/swap-out-labels'
import { cn } from '@/ui/lib/utils'

// Frosted glass with a lit top edge and a soft, layered drop shadow, so the chip reads as raised
// and the opened card as raised further.
export const PILL_SHADOW =
  '0 6px 16px -4px rgba(17,24,39,0.18), 0 1px 3px rgba(17,24,39,0.10), inset 0 1px 0 rgba(255,255,255,0.75), inset 0 -1px 0 rgba(17,24,39,0.05)'
export const CARD_SHADOW =
  '0 28px 56px -14px rgba(17,24,39,0.32), 0 10px 20px -10px rgba(17,24,39,0.18), 0 1px 3px rgba(17,24,39,0.10), inset 0 1px 0 rgba(255,255,255,0.85), inset 0 -1px 0 rgba(17,24,39,0.05)'

const CARD_WIDTH = 'min(340px, calc(100vw - 40px))'

export interface SwapOutStatusPillProps {
  payout: SwapOutView
  /** Open the full progress screen. */
  onOpen: (payout: SwapOutView) => void
  /** The user has seen a finished payout's outcome: the chip will not come back for it. */
  onAcknowledge?: (payout: SwapOutView) => void
  /** The inbox zone at the chip's right end (divider included by the caller); shown while the chip is closed. */
  tail?: ReactNode
}

/**
 * A one-line chip for a payout the app still has work on — and, once it ends, for its outcome until the
 * user confirms it. Tapping it morphs the chip into a card
 * that floats over the screen (nothing underneath moves); the card's button opens the full progress.
 */
export function SwapOutStatusPill({ payout, onOpen, onAcknowledge, tail }: SwapOutStatusPillProps) {
  const { t, i18n } = useTranslation()
  const formatSats = useFormatSats()
  const reduce = useReducedMotion()
  const [open, setOpen] = useState(false)

  // Re-evaluated every minute: the chip turns urgent on its own as the deadline nears.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const result = isSwapOutTerminalStage(payout.stage) ? payout.stage : null
  const appNeeded = swapOutNeedsAppOpen(payout.stage, payout.payoutTxId)
  // Once the sweep is broadcast the chain does the waiting: no reopen deadline to warn about.
  const urgent = result === null && appNeeded && swapOutIsUrgent(payout.deadline, now)
  const time = formatSwapOutReopenTime(swapOutReopenBy(payout.deadline), i18n.language)
  const states = swapOutStepStates(payout.stage, payout.failureReason, payout.payoutTxId)
  const hint = swapOutWaitingHint(payout, t)
  const Icon =
    result === 'completed' ? Check
    : result === 'refunded' ? Undo2
    : result === 'aborted' ? Ban
    : urgent ? TriangleAlert
    : Hourglass
  const spring = reduce ? { duration: 0 } : { type: 'spring' as const, stiffness: 420, damping: 38 }
  const fade = (delay = 0) => ({ duration: reduce ? 0 : 0.16, delay: reduce ? 0 : delay })

  const chipLabel =
    result === 'completed' ? t('swapOut.banner.pillDone')
    : result === 'refunded' ? t('swapOut.banner.pillRefunded')
    : result === 'aborted' ? t('swapOut.banner.pillStopped')
    : urgent ? t('swapOut.banner.pillUrgent')
    : t('swapOut.banner.pillProgress')
  const title =
    result === 'completed' ? t('swapOut.banner.doneTitle')
    : result === 'refunded' ? t('swapOut.banner.refundedTitle')
    : result === 'aborted' ? t('swapOut.banner.stoppedTitle')
    : urgent ? t('swapOut.banner.titleUrgent')
    : t('swapOut.banner.title')

  // Closing a finished payout's card is the confirmation; a running one just folds back.
  const dismiss = () => {
    setOpen(false)
    if (result) onAcknowledge?.(payout)
  }


  const chip = (
    <span className="flex items-center gap-1.5 h-9 pl-2.5 pr-3.5 whitespace-nowrap">
      <Icon className="w-4 h-4 text-brand" />
      <span className="text-label font-medium text-foreground">{chipLabel}</span>
    </span>
  )

  return (
    <div className="relative">
      {/* Keeps the header's layout: the live chip below floats, so this copy holds its space. */}
      <div aria-hidden="true" className="invisible flex items-center">
        {chip}
        {tail}
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            key="scrim"
            className="fixed inset-0 z-40 bg-foreground/20 backdrop-blur-[3px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade()}
            onClick={dismiss}
            data-testid="swap-out-pill-scrim"
          />
        )}
      </AnimatePresence>

      <motion.div
        layout
        transition={spring}
        className={cn(
          'absolute right-0 top-0 z-50 overflow-hidden border backdrop-blur-xl backdrop-saturate-150',
          // Urgency is carried by the border alone; the glass keeps one fill either way.
          open ? 'bg-background-elevated/90' : 'bg-background-elevated/70',
          urgent && 'border-accent-warning',
          result === 'completed' && 'border-accent-success',
          (result === 'refunded' || result === 'aborted') && 'border-accent-danger',
          !urgent && !result && 'border-white/60',
        )}
        style={{
          borderRadius: open ? 28 : 18,
          boxShadow: open ? CARD_SHADOW : PILL_SHADOW,
          width: open ? CARD_WIDTH : undefined,
        }}
      >
        {open ? (
          <motion.div
            role="dialog"
            aria-label={title}
            className="p-4 flex flex-col gap-3"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={fade(0.12)}
          >
            <div className="flex items-start gap-3">
              <span className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center bg-brand/10 text-brand">
                <Icon className="w-5 h-5" />
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-body font-semibold text-foreground">
                  {title}
                </p>
                <p className="text-label text-foreground-muted">{hint?.short ?? swapOutStageLabel(payout.stage, t)}</p>
              </div>
              <button
                type="button"
                onClick={dismiss}
                aria-label={t('common.close')}
                data-testid="swap-out-pill-close"
                className="w-8 h-8 -mr-1 -mt-1 shrink-0 rounded-full flex items-center justify-center text-foreground-muted active:bg-foreground/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {states && (
              <div className="flex gap-1.5" aria-hidden="true">
                {SWAP_OUT_STEPS.map((step) => (
                  <span
                    key={step}
                    className={cn(
                      'h-1.5 flex-1 rounded-full',
                      states[step] === 'done' && 'bg-brand',
                      states[step] === 'active' && 'bg-brand/50 animate-pulse',
                      states[step] === 'pending' && 'bg-foreground/10',
                      states[step] === 'failed' && 'bg-accent-danger',
                    )}
                  />
                ))}
              </div>
            )}

            <div className="flex items-baseline justify-between text-label">
              <span className="text-foreground-muted">{t('swapOut.youReceive')}</span>
              <span className="font-semibold text-foreground">{formatSats(payout.receiveAmount)}</span>
            </div>

            {result ? (
              <div
                className="flex flex-col gap-1 text-label text-foreground-muted leading-relaxed"
                data-testid="swap-out-pill-result"
              >
                {result === 'completed' ? (
                  <p>{t('swapOut.banner.doneBody')}</p>
                ) : (
                  <>
                    {visibleSwapOutFailureReason(payout.stage, payout.failureReason) && (
                      <p>
                        {swapOutFailureLabel(
                          visibleSwapOutFailureReason(payout.stage, payout.failureReason) as string,
                          t,
                        )}
                      </p>
                    )}
                    <p>{payout.hasOpenPayments ? t('swapOut.refund.pending') : t('swapOut.refund.done')}</p>
                  </>
                )}
              </div>
            ) : (
              <p className="text-label text-foreground-muted leading-relaxed" data-testid="swap-out-pill-keep-open">
                {!appNeeded ? (hint?.long ?? '') : urgent ? t('swapOut.banner.bodyUrgent', { time }) : t('swapOut.keepOpen', { time })}
              </p>
            )}

            {result ? (
              <div className="flex flex-col gap-1">
                <Button variant="primary" size="md" data-testid="swap-out-pill-confirm" onClick={dismiss}>
                  {t('swapOut.banner.confirm')}
                </Button>
                <Button
                  variant="ghost"
                  size="md"
                  data-testid="swap-out-pill-open"
                  onClick={() => {
                    setOpen(false)
                    onAcknowledge?.(payout)
                    onOpen(payout)
                  }}
                >
                  {t('swapOut.banner.details')}
                </Button>
              </div>
            ) : (
              <Button
                variant="primary"
                size="md"
                data-testid="swap-out-pill-open"
                onClick={() => {
                  setOpen(false)
                  onOpen(payout)
                }}
              >
                {t('swapOut.banner.open')}
              </Button>
            )}
          </motion.div>
        ) : (
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-expanded={false}
              aria-haspopup="dialog"
              data-testid="swap-out-pill"
              data-urgent={urgent}
              data-result={result ?? undefined}
              // The chip is 36px tall; its tap target is 44px.
              className="relative block cursor-pointer before:absolute before:inset-x-0 before:-inset-y-1 before:content-['']"
            >
              {chip}
            </button>
            {tail}
          </div>
        )}
      </motion.div>
    </div>
  )
}
