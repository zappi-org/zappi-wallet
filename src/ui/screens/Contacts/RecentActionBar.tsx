import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { RecentAction } from '@/ui/hooks/use-recent-action'

/**
 * Says what was just done, at the bottom above the tab dock: it rises in 200ms and sinks out in 150ms.
 * Reduced motion keeps the fade and drops the movement.
 */
export function RecentActionBar({ action, onDone }: { action: RecentAction | null; onDone?: () => void }) {
  const reduceMotion = useReducedMotion()
  const y = reduceMotion ? 0 : 24
  // Portalled so no transformed ancestor of the screen can pin it. The live region is always there, so the text is announced when it arrives.
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      data-stay-live
      className="pointer-events-none fixed inset-x-0 z-[75] flex justify-center px-4"
      style={{ bottom: 'calc(var(--app-bottom-nav-clearance) + 0.5rem)' }}
    >
      <AnimatePresence>
        {action && (
          <motion.p
            key={action.id}
            initial={{ opacity: 0, y }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.2, 0, 0, 1] } }}
            exit={{ opacity: 0, y, transition: { duration: 0.15, ease: [0.4, 0, 1, 1] } }}
            className={`flex w-full max-w-sm items-center rounded-card bg-foreground px-4 py-3 text-caption font-semibold text-white shadow-card ${action.undo ? 'pointer-events-auto justify-between gap-3' : 'justify-center text-center'}`}
          >
            {action.message}
            {action.undo && (
              <button
                type="button"
                onClick={() => { action.undo?.run(); onDone?.() }}
                className="shrink-0 text-brand-200 active:opacity-70"
              >
                {action.undo.label}
              </button>
            )}
          </motion.p>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  )
}
