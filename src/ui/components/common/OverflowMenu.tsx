import { forwardRef, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

/** A 28px round button with a 44px hit area. */
export const RoundButton = forwardRef<HTMLButtonElement, {
  label: string
  onClick: () => void
  disabled?: boolean
  tone?: 'neutral' | 'brand'
  children: React.ReactNode
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'children'>>(function RoundButton({ label, onClick, disabled, tone = 'neutral', children, ...rest }, ref) {
  return (
    <button ref={ref} type="button" aria-label={label} onClick={onClick} disabled={disabled} className="group flex h-11 w-11 shrink-0 items-center justify-center disabled:opacity-40" {...rest}>
      <span className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors duration-100 ${tone === 'brand' ? 'bg-brand text-white' : 'bg-foreground/[0.06] text-foreground-muted group-active:bg-foreground/[0.14]'}`}>
        {children}
      </span>
    </button>
  )
})

const icon = { className: 'h-3.5 w-3.5', strokeWidth: 1.5, absoluteStrokeWidth: true } as const

export interface OverflowItem {
  label: string
  icon: ReactNode
  onSelect: () => void
  /** Destructive: printed in the danger colour. */
  danger?: boolean
  /** The action takes focus elsewhere (an input), so it is not sent back to the ⋯ button. */
  movesFocus?: boolean
}

/**
 * The ⋯ menu: a round button that opens a small list from its corner.
 * Opens in 150ms (fade and scale 0.95 → 1), closes in 100ms by fading only; reduced motion drops the scale.
 * The items arrive together, never one after another. Outside taps and Escape close it, arrows move between items.
 */
export function OverflowMenu({ label, items }: { label: string; items: OverflowItem[] }) {
  const [open, setOpen] = useState(false)
  const reduceMotion = useReducedMotion()
  const wrap = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  // Tapping outside closes the menu.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  // Focus moves into the menu when it opens.
  useEffect(() => {
    if (open) wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [open])

  const close = () => { setOpen(false); trigger.current?.focus() }
  const onMenuKey = (e: React.KeyboardEvent) => {
    const els = [...(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const at = els.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown') { e.preventDefault(); els[(at + 1) % els.length]?.focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); els[(at - 1 + els.length) % els.length]?.focus() }
    else if (e.key === 'Home') { e.preventDefault(); els[0]?.focus() }
    else if (e.key === 'End') { e.preventDefault(); els[els.length - 1]?.focus() }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === 'Tab') setOpen(false)
  }
  const pick = (item: OverflowItem) => () => { setOpen(false); if (!item.movesFocus) trigger.current?.focus(); item.onSelect() }
  const itemClass = 'flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-caption font-medium hover:bg-foreground/[0.04] focus:bg-foreground/[0.04] focus:outline-none'

  return (
    <div ref={wrap} className="relative">
      <RoundButton ref={trigger} label={label} onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}>
        <MoreHorizontal {...icon} />
      </RoundButton>
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            onKeyDown={onMenuKey}
            style={{ transformOrigin: 'top right' }}
            initial={{ opacity: 0, scale: reduceMotion ? 1 : 0.95 }}
            animate={{ opacity: 1, scale: 1, transition: { duration: 0.15, ease: [0.2, 0, 0, 1] } }}
            exit={{ opacity: 0, pointerEvents: 'none', transition: { duration: 0.1 } }}
            className="absolute right-0 top-full z-10 mt-1 w-44 rounded-card bg-background-card p-1 shadow-paper"
          >
            {items.map((item) => (
              <button key={item.label} type="button" role="menuitem" onClick={pick(item)} className={`${itemClass} ${item.danger ? 'text-accent-danger' : 'text-foreground'}`}>
                {item.icon}{item.label}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
