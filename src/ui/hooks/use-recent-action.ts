import { useCallback, useEffect, useRef, useState } from 'react'

export interface RecentAction {
  /** Changes with every action, so a new one replaces the one still showing. */
  id: number
  message: string
  /** A way to take the action back; the bar shows it as a button and waits longer for it. */
  undo?: { label: string; run: () => void }
}

/** How long an action with an undo stays up: enough to read it and reach the button. */
const UNDO_MS = 5000

/** The action being shown, and how to show a new one. It clears itself after `ms`; a newer action restarts the wait. */
export function useRecentAction(ms = 3000) {
  const [action, setAction] = useState<RecentAction | null>(null)
  const seq = useRef(0)
  const show = useCallback((message: string, undo?: RecentAction['undo']) => setAction({ id: ++seq.current, message, undo }), [])
  useEffect(() => {
    if (!action) return
    const id = setTimeout(() => setAction(null), action.undo ? UNDO_MS : ms)
    return () => clearTimeout(id)
  }, [action, ms])
  const clear = useCallback(() => setAction(null), [])
  return [action, show, clear] as const
}
