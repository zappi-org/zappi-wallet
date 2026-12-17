import { useEffect, useRef, useSyncExternalStore } from 'react'

/**
 * "Open this when the wallet is ready": set by tapping a swap push notification (service worker
 * message, or the `?open=` param when the tap had to start the app) and consumed once the wallet is
 * unlocked. Holds a target only; the lock screen is never skipped.
 */
export type PushOpenTarget = 'swap-progress'

export const PUSH_OPEN_MAX_AGE_MS = 2 * 60_000
const PARAM = 'open'
const TARGETS: readonly string[] = ['swap-progress']

interface Intent {
  target: PushOpenTarget
  at: number
}

let pending: Intent | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

export function recordPushOpenIntent(target: PushOpenTarget, now: number = Date.now()): void {
  pending = { target, at: now }
  emit()
}

/** The pending target if it is still fresh; an expired one is dropped. */
export function peekPushOpenIntent(now: number = Date.now()): PushOpenTarget | null {
  if (pending && now - pending.at > PUSH_OPEN_MAX_AGE_MS) {
    pending = null
    emit()
  }
  return pending?.target ?? null
}

/** Run-once: returns the pending target and clears it. */
export function consumePushOpenIntent(now: number = Date.now()): PushOpenTarget | null {
  const target = peekPushOpenIntent(now)
  if (target) {
    pending = null
    emit()
  }
  return target
}

export function clearPushOpenIntent(): void {
  if (pending) {
    pending = null
    emit()
  }
}

/** Reads `?open=<target>` from the URL, records it, and removes the param so a reload does not repeat it. */
export function takePushOpenParam(
  loc: Pick<Location, 'href'> = window.location,
  hist: Pick<History, 'replaceState' | 'state'> = window.history,
  now: number = Date.now(),
): void {
  let url: URL
  try {
    url = new URL(loc.href)
  } catch {
    return
  }
  const value = url.searchParams.get(PARAM)
  if (value === null) return
  url.searchParams.delete(PARAM)
  hist.replaceState(hist.state, '', `${url.pathname}${url.search}${url.hash}`)
  if (TARGETS.includes(value)) recordPushOpenIntent(value as PushOpenTarget, now)
}

/** Listens for the service worker's `zappi-push-open` message. Returns the unsubscribe. */
export function listenForPushOpen(target: EventTarget | null | undefined): () => void {
  if (!target) return () => {}
  const listener = (event: Event) => {
    const data = (event as MessageEvent).data as { type?: string; target?: string } | null | undefined
    if (data?.type !== 'zappi-push-open' || !data.target || !TARGETS.includes(data.target)) return
    recordPushOpenIntent(data.target as PushOpenTarget)
  }
  target.addEventListener('message', listener)
  return () => target.removeEventListener('message', listener)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Reactive view of the pending target (null when none). */
export function usePushOpenIntent(): PushOpenTarget | null {
  return useSyncExternalStore(subscribe, () => pending?.target ?? null)
}

/**
 * Runs `run` once when the intent for `target` is pending and `enabled` (e.g. the wallet is unlocked and
 * there is a swap to show). While not enabled the intent just waits, until it expires.
 */
export function useRunPushOpenIntent(target: PushOpenTarget, enabled: boolean, run: () => void): void {
  const intent = usePushOpenIntent()
  const runRef = useRef(run)
  useEffect(() => {
    runRef.current = run
  })
  useEffect(() => {
    if (!enabled || intent !== target) return
    if (consumePushOpenIntent() === target) runRef.current()
  }, [enabled, intent, target])
}
