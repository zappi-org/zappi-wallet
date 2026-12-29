import { useCallback, useEffect, useRef, useState } from 'react'

export interface RecentAction {
  /** Changes with every action, so a new one replaces the one still showing. */
  id: number
  message: string
}

/** The action being shown, and how to show a new one. It clears itself after `ms`; a newer action restarts the wait. */
export function useRecentAction(ms = 3000) {
  const [action, setAction] = useState<RecentAction | null>(null)
  const seq = useRef(0)
  const show = useCallback((message: string) => setAction({ id: ++seq.current, message }), [])
  useEffect(() => {
    if (!action) return
    const id = setTimeout(() => setAction(null), ms)
    return () => clearTimeout(id)
  }, [action, ms])
  return [action, show] as const
}
