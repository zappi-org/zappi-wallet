import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { motion, useReducedMotion } from 'motion/react'
import { Check, CircleHelp, X } from 'lucide-react'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { SWAP_OUT_STEPS } from '@/ui/utils/swap-out-labels'
import { cn } from '@/ui/lib/utils'

const PAGES = 3

// Page 1 and 2 share one stage: the second step, bubble and all, slides up to become page 2's title.
// The geometry is fixed so that move can be a plain translate.
const TITLE_H = 36
const TITLE_GAP = 12
const ROW_H = 36
const ROW_GAP = 20
const MOVING_STEP = SWAP_OUT_STEPS.indexOf('inProgress')
const rowTop = (index: number) => TITLE_H + TITLE_GAP + index * (ROW_H + ROW_GAP)
const FLOW_HEIGHT = rowTop(SWAP_OUT_STEPS.length) - ROW_GAP

const TITLE_CLASS = 'h-9 flex items-center text-subtitle font-semibold text-foreground'

export interface SwapOutIntroSheetProps {
  isOpen: boolean
  /** Dismissed without finishing: nothing is remembered. */
  onClose: () => void
  /** Finished the last page; carries the checkbox state. */
  onDone: (dontShowAgain: boolean) => void
  /** Saved choice, so reopening from the help button can undo it. */
  dontShowAgain: boolean
}

export function SwapOutIntroSheet({ isOpen, onClose, onDone, dontShowAgain }: SwapOutIntroSheetProps) {
  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} portal closeWhenCovered>
      <IntroPages onDone={onDone} dontShowAgain={dontShowAgain} />
    </BottomSheet>
  )
}

function AppBody({ testId }: { testId?: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-3 text-body text-foreground-muted leading-relaxed" data-testid={testId}>
      <p>{t('swapOut.intro.appBody')}</p>
      <p>{t('swapOut.intro.appResume')}</p>
    </div>
  )
}

/** Page 3. `ghost` renders the inert copy used only to measure the sheet's height. */
function KeepOpenPage({
  checked,
  onCheckedChange,
  ghost = false,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  ghost?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-4">
      <h2 className={TITLE_CLASS}>{t('swapOut.intro.keepTitle')}</h2>
      <ul className="flex flex-col gap-3 text-body text-foreground">
        <li className="flex items-start gap-3">
          <Check className="w-5 h-5 shrink-0 text-brand mt-0.5" strokeWidth={3} />
          {t('swapOut.intro.keepScreen')}
        </li>
        <li className="flex items-start gap-3">
          <Check className="w-5 h-5 shrink-0 text-brand mt-0.5" strokeWidth={3} />
          {t('swapOut.intro.orReopen')}
        </li>
        <li className="flex items-start gap-3">
          <X className="w-5 h-5 shrink-0 text-accent-danger mt-0.5" strokeWidth={3} />
          {t('swapOut.intro.closing')}
        </li>
      </ul>
      <label className="flex items-center gap-3 text-label text-foreground-muted cursor-pointer min-h-[44px]">
        <input
          type="checkbox"
          className="w-5 h-5 accent-brand"
          checked={checked}
          disabled={ghost}
          tabIndex={ghost ? -1 : undefined}
          onChange={(event) => onCheckedChange(event.target.checked)}
          data-testid={ghost ? undefined : 'swap-out-intro-dont-show'}
        />
        {t('swapOut.intro.dontShowAgain')}
      </label>
    </div>
  )
}

/** Pages 1 and 2: one stage, so the second step can travel from the list into the title. */
function FlowStage({ second }: { second: boolean }) {
  const { t } = useTranslation()
  const reduce = useReducedMotion()
  const seconds = (value: number) => (reduce ? 0 : value)

  return (
    <div className="absolute inset-0">
      <motion.h2
        className={cn(TITLE_CLASS, 'absolute inset-x-0 top-0')}
        aria-hidden={second || undefined}
        initial={false}
        animate={{ opacity: second ? 0 : 1 }}
        transition={{ duration: seconds(0.2) }}
      >
        {t('swapOut.intro.flowTitle')}
      </motion.h2>

      {SWAP_OUT_STEPS.slice(0, -1).map((step, index) => (
        <motion.span
          key={`line-${step}`}
          data-testid="swap-out-intro-line"
          className="absolute w-0.5 bg-foreground/10"
          // Between this bubble (24px, centred in its row) and the next, 4px clear of each like the progress stepper.
          style={{ left: 11, top: rowTop(index) + ROW_H / 2 + 12 + 4, height: ROW_H + ROW_GAP - 24 - 8 }}
          aria-hidden="true"
          initial={false}
          animate={{ opacity: second ? 0 : 1 }}
          transition={{ duration: seconds(0.25) }}
        />
      ))}

      {SWAP_OUT_STEPS.map((step, index) => {
        const moving = index === MOVING_STEP
        const leaving = second && !moving
        return (
          <motion.div
            key={step}
            className="absolute inset-x-0 flex items-center gap-3 text-body text-foreground"
            style={{ top: rowTop(index), height: ROW_H }}
            aria-hidden={leaving || undefined}
            initial={false}
            animate={moving ? { y: second ? -rowTop(index) : 0 } : { opacity: leaving ? 0 : 1 }}
            transition={
              moving ? { duration: seconds(0.45), ease: 'easeInOut' } : { duration: seconds(0.25) }
            }
          >
            <span className="w-6 h-6 shrink-0 rounded-full bg-brand/10 text-brand text-caption font-semibold flex items-center justify-center">
              <motion.span
                initial={false}
                animate={{ opacity: moving && second ? 0 : 1 }}
                transition={{ duration: seconds(0.2) }}
              >
                {index + 1}
              </motion.span>
            </span>
            {/* On page 2 this very label is the title: same element, same size, nothing to swap at the end. */}
            <span role={moving && second ? 'heading' : undefined} aria-level={moving && second ? 2 : undefined}>
              {t(`swapOut.step.${step}`)}
            </span>
          </motion.div>
        )
      })}

      {second && (
        <motion.div
          className="absolute inset-x-0"
          style={{ top: TITLE_H + TITLE_GAP }}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: seconds(0.3), delay: seconds(0.3) }}
        >
          <AppBody testId="swap-out-intro-body" />
        </motion.div>
      )}
    </div>
  )
}

function IntroPages({
  onDone,
  dontShowAgain,
}: {
  onDone: (dontShowAgain: boolean) => void
  dontShowAgain: boolean
}) {
  const { t } = useTranslation()
  const reduce = useReducedMotion()
  const [page, setPage] = useState(1)
  const [checked, setChecked] = useState(dontShowAgain)
  const last = page === PAGES

  return (
    <div className="px-5 pt-2 pb-app flex flex-col gap-4" data-testid="swap-out-intro" data-page={page}>
      {/* Every page stacked invisibly: the stage is as tall as the tallest one, so the sheet never resizes. */}
      <div className="relative">
        <div className="invisible grid" aria-hidden="true" inert data-testid="swap-out-intro-sizer">
          <div style={{ gridArea: '1 / 1', height: FLOW_HEIGHT }} />
          <div style={{ gridArea: '1 / 1' }}>
            <div style={{ height: TITLE_H, marginBottom: TITLE_GAP }} />
            <AppBody />
          </div>
          <div style={{ gridArea: '1 / 1' }}>
            <KeepOpenPage checked={checked} onCheckedChange={() => {}} ghost />
          </div>
        </div>

        {page < PAGES ? (
          <FlowStage second={page === 2} />
        ) : (
          <motion.div
            className="absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: reduce ? 0 : 0.2 }}
          >
            <KeepOpenPage checked={checked} onCheckedChange={setChecked} />
          </motion.div>
        )}
      </div>

      <div className="flex justify-center gap-2" aria-hidden="true">
        {Array.from({ length: PAGES }, (_, index) => (
          <span
            key={index}
            className={cn('w-2 h-2 rounded-full', index + 1 === page ? 'bg-brand' : 'bg-foreground/15')}
          />
        ))}
      </div>

      {last ? (
        <Button variant="primary" size="lg" onClick={() => onDone(checked)}>
          {t('swapOut.intro.done')}
        </Button>
      ) : (
        <Button variant="primary" size="lg" onClick={() => setPage(page + 1)}>
          {t('swapOut.intro.next')}
        </Button>
      )}
    </div>
  )
}

export function SwapOutHelpButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t('swapOut.intro.help')}
      data-testid="swap-out-help"
      className="w-10 h-10 flex items-center justify-center rounded-full text-foreground-muted active:bg-foreground/[0.06]"
    >
      <CircleHelp className="w-5 h-5" />
    </button>
  )
}
