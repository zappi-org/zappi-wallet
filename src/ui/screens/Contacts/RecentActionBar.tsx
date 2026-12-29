import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { RecentAction } from '@/ui/hooks/use-recent-action'

/**
 * Says what was just done, at the bottom above the tab dock: it rises in 200ms and sinks out in 150ms.
 * Reduced motion keeps the fade and drops the movement.
 */
export function RecentActionBar({ action }: { action: RecentAction | null }) {
  const reduceMotion = useReducedMotion()
  const y = reduceMotion ? 0 : 24
  // Portalled so no transformed ancestor of the screen can pin it. The live region is always there, so the text is announced when it arrives.
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 z-[55] flex justify-center px-4"
      style={{ bottom: 'calc(var(--app-bottom-nav-clearance) + 0.5rem)' }}
    >
      <AnimatePresence>
        {action && (
          <motion.p
            key={action.id}
            initial={{ opacity: 0, y }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.2, 0, 0, 1] } }}
            exit={{ opacity: 0, y, transition: { duration: 0.15, ease: [0.4, 0, 1, 1] } }}
            className="w-full max-w-sm rounded-card bg-foreground px-4 py-3 text-center text-caption font-semibold text-white shadow-card"
          >
            {action.message}
          </motion.p>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  )
}
