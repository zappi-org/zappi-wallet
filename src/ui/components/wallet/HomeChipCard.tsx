import { useEffect, useRef, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/ui/components/common/Button'
import { useEscapeDismiss } from '@/ui/hooks/use-escape-dismiss'

const CARD_SHADOW =
  '0 28px 56px -14px rgba(17,24,39,0.32), 0 10px 20px -10px rgba(17,24,39,0.18), 0 1px 3px rgba(17,24,39,0.10), inset 0 1px 0 rgba(255,255,255,0.85), inset 0 -1px 0 rgba(17,24,39,0.05)'
const CARD_WIDTH = 'min(340px, calc(100vw - 40px))'

export interface HomeChipCardProps {
  open: boolean
  icon: ReactNode
  title: string
  subtitle?: string
  /** "See the 3 received tokens ›": opens the inbox on that category; left out when there is nothing more to see. */
  moreLabel?: string
  onMore?: () => void
  primaryLabel: string
  onPrimary: () => void
  primaryDisabled?: boolean
  secondaryLabel: string
  onSecondary: () => void
  busy?: boolean
  /** The text area was tapped: the full sheet opens. */
  onDetails: () => void
  /** The scrim and Escape: only the card closes. */
  onClose: () => void
}

/**
 * The card a home chip's phrase opens (design 19): it floats under the chip over a dimmed, blurred home, the
 * same frame and motion as the swap chip's card. Like that card it is a labelled dialog without aria-modal;
 * focus moves to its title and Escape closes it.
 */
export function HomeChipCard({ open, icon, title, subtitle, moreLabel, onMore, primaryLabel, onPrimary, primaryDisabled, secondaryLabel, onSecondary, busy, onDetails, onClose }: HomeChipCardProps) {
  const reduce = useReducedMotion()
  const fade = (delay = 0) => ({ duration: reduce ? 0 : 0.16, delay: reduce ? 0 : delay })
  const titleRef = useRef<HTMLButtonElement>(null)
  useEscapeDismiss(open, onClose)
  useEffect(() => {
    if (open) titleRef.current?.focus()
  }, [open])

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="scrim"
            className="fixed inset-0 z-40 bg-foreground/20 backdrop-blur-[3px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade()}
            onClick={onClose}
            data-testid="home-chip-card-scrim"
          />
          <motion.div
            key="card"
            role="dialog"
            aria-label={title}
            className="absolute right-0 top-full z-50 mt-2 flex flex-col gap-3 rounded-[28px] border border-white/60 bg-background-elevated/90 p-4 backdrop-blur-xl backdrop-saturate-150"
            style={{ width: CARD_WIDTH, boxShadow: CARD_SHADOW }}
            initial={{ opacity: 0, y: reduce ? 0 : -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduce ? 0 : -6 }}
            transition={fade()}
          >
            <button ref={titleRef} type="button" onClick={onDetails} className="flex items-start gap-3 text-left">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">{icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-body font-semibold text-foreground">{title}</span>
                {subtitle && <span className="block truncate text-label text-foreground-muted">{subtitle}</span>}
              </span>
            </button>
            {moreLabel && (
              <button type="button" onClick={onMore} className="flex min-h-11 items-center gap-0.5 self-start text-label font-medium text-brand">
                {moreLabel}
                <ChevronRight className="h-3.5 w-3.5" aria-hidden />
              </button>
            )}
            <div className="flex flex-col gap-1">
              <Button variant="primary" size="md" className="h-11" loading={busy} disabled={primaryDisabled} onClick={onPrimary}>{primaryLabel}</Button>
              <Button variant="ghost" size="md" className="h-11" disabled={busy} onClick={onSecondary}>{secondaryLabel}</Button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
