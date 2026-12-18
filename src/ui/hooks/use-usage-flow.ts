/**
 * useUsageFlow — thin UI hook over the usage statistics collector.
 *
 * Only closed-allowlist values go in: a flow name, a step name, an outcome and (for
 * failures) the `code` of a TYPED domain error. Nothing else is accepted, so nothing
 * else can leak. Safe without a ServiceProvider or with the no-op collector: every call
 * degrades to nothing.
 *
 * A screen that unmounts with its attempt still open closes it as `abandon`; the collector
 * is the backstop on pagehide or when the same flow starts again (see docs/usage-stats.md).
 */
import { useContext, useEffect, useMemo, useRef } from 'react'
import { ServiceContext } from './service-context-value'
import type { UsageStatsUseCase } from '@/core/ports/driving/usage-stats.usecase'
import { USAGE_ERROR_CODES, type UsageErrorCode, type UsageFlow, type UsageStep } from '@/core/constants/usage-stats-allowlist'

/**
 * The typed `code` of a domain error (BaseError, a Result's `error`), or undefined for
 * anything else. Never reads `message`. Security codes are not UsageErrorCodes, so they
 * come back undefined here (the collector would drop them anyway).
 */
export function usageErrorCode(error: unknown): UsageErrorCode | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && (USAGE_ERROR_CODES as readonly string[]).includes(code)
    ? (code as UsageErrorCode)
    : undefined
}

/** One-off failure report for code that has the registry but no flow component (handlers). */
export function reportUsageFailure(usage: UsageStatsUseCase | undefined, flow: UsageFlow, error?: unknown): void {
  try {
    usage?.finishFlow(flow, 'fail', usageErrorCode(error))
  } catch {
    // statistics never affect the app
  }
}

export interface UsageFlowHandle {
  /** Open the attempt once per mounted component (idempotent; StrictMode safe). */
  start(): void
  /** Record the step the user is on. Reopens a finished attempt on a different step; use resume() to retry the same one. */
  step(step: UsageStep): void
  /** A retry after a failure: reopen the attempt at the last recorded step. No-op while open. */
  resume(): void
  ok(): void
  /** `error` is read only for its typed `code`; omit it (or pass a non-typed error) for a plain fail. */
  fail(error?: unknown): void
  /** Close a still-open attempt as `abandon` (the screen is gone). No-op when finished or never started. */
  abandon(): void
}

export interface UsageFlowOptions {
  /** Use this collector instead of the registry's (screens rendered outside a ServiceProvider). */
  collector?: UsageStatsUseCase
  /**
   * Whether the user has consented yet (default true: the collector gates by itself). While
   * false nothing is forwarded and nothing is buffered. When it turns true the attempt is
   * opened and the CURRENT step recorded, then recording continues normally.
   */
  enabled?: boolean
}

export function useUsageFlow(flow: UsageFlow, options: UsageFlowOptions = {}): UsageFlowHandle {
  const fromRegistry = useContext(ServiceContext)?.usageStats
  const usage = options.collector ?? fromRegistry
  const enabled = options.enabled ?? true
  const enabledRef = useRef(enabled)
  useEffect(() => { enabledRef.current = enabled }, [enabled])
  const wantedRef = useRef(false) // start() was called
  const startedRef = useRef(false) // the collector has an attempt for this mount
  const finishedRef = useRef(false)
  const lastStepRef = useRef<UsageStep | null>(null)
  const forwardedStepRef = useRef<UsageStep | null>(null) // last step sent for the open attempt
  const finishedStepRef = useRef<UsageStep | null>(null) // step the attempt finished at

  const handle = useMemo<UsageFlowHandle>(() => {
    const safe = (fn: (u: UsageStatsUseCase) => void) => {
      try {
        if (usage && enabledRef.current) fn(usage)
      } catch {
        // statistics never affect the app
      }
    }
    const open = () => {
      startedRef.current = true
      finishedRef.current = false
      forwardedStepRef.current = null
      safe((u) => u.startFlow(flow))
    }
    return {
      start() {
        wantedRef.current = true
        if (startedRef.current || !enabledRef.current) return
        open()
      },
      step(step) {
        lastStepRef.current = step
        if (!enabledRef.current) return
        // A late effect re-reporting the step an attempt already finished at must not reopen it.
        if (finishedRef.current && finishedStepRef.current === step) return
        if (!startedRef.current) return // before start(), or before consent
        if (!finishedRef.current && forwardedStepRef.current === step) return // already recorded
        safe((u) => {
          if (finishedRef.current) {
            finishedRef.current = false
            u.startFlow(flow)
          }
          forwardedStepRef.current = step
          u.setStep(flow, step)
        })
      },
      resume() {
        if (!finishedRef.current || !lastStepRef.current) return
        const last = lastStepRef.current
        finishedRef.current = false
        forwardedStepRef.current = last
        safe((u) => {
          u.startFlow(flow)
          u.setStep(flow, last)
        })
      },
      ok() {
        finishedRef.current = true
        finishedStepRef.current = lastStepRef.current
        safe((u) => u.finishFlow(flow, 'ok'))
      },
      fail(error) {
        finishedRef.current = true
        finishedStepRef.current = lastStepRef.current
        safe((u) => u.finishFlow(flow, 'fail', usageErrorCode(error)))
      },
      abandon() {
        if (!startedRef.current || finishedRef.current) return
        finishedRef.current = true
        finishedStepRef.current = lastStepRef.current
        safe((u) => u.finishFlow(flow, 'abandon'))
      },
    }
  }, [usage, flow])

  // The screen going away with its attempt still open is an abandon, closed NOW so the duration
  // is the real time in the flow. The close is deferred and cancelled when the same instance
  // mounts again (React StrictMode runs effect cleanup + setup on a live component).
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      setTimeout(() => {
        if (!mountedRef.current) handle.abandon()
      }, 0)
    }
  }, [handle])

  // Consent arrives after the flow was started: open the attempt now at the current step.
  useEffect(() => {
    if (!enabled || !wantedRef.current || startedRef.current) return
    handle.start()
    if (lastStepRef.current) handle.step(lastStepRef.current)
  }, [enabled, handle])

  return handle
}
