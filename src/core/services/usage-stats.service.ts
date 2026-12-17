import {
  bucketDuration,
  buildUsageBatchBody,
  isSecurityErrorCode,
  isUsageStep,
  USAGE_BATCH_MAX_EVENTS,
  USAGE_FLOWS,
  validateUsageEvent,
  type UsageAppInfo,
  type UsageEvent,
  type UsageFlow,
  type UsageStep,
} from '@/core/constants/usage-stats-allowlist'
import type { UsageStatsTransport } from '@/core/ports/driven/usage-stats-transport.port'
import type { UsageStatsUseCase } from '@/core/ports/driving/usage-stats.usecase'

export interface UsageStatsDeps {
  transport: UsageStatsTransport
  /** Both conditions: setting === true and a configured endpoint. */
  isEnabled: () => boolean
  app: () => UsageAppInfo
  /** Monotonic milliseconds (performance.now). Wall-clock time is never used. */
  now: () => number
}

interface OpenFlow {
  startedAt: number
  step: UsageStep | null
  /** An invalid value was seen: the attempt produces no event. */
  poisoned: boolean
}

export function createUsageStatsService(deps: UsageStatsDeps): UsageStatsUseCase {
  const open = new Map<UsageFlow, OpenFlow>()
  let queue: UsageEvent[] = []

  const guarded = (): boolean => {
    let enabled = false
    try {
      enabled = deps.isEnabled()
    } catch {
      enabled = false
    }
    if (!enabled) {
      open.clear()
      queue = []
    }
    return enabled
  }

  function emit(flow: UsageFlow, f: OpenFlow, outcome: string, errorCode?: string): void {
    if (f.poisoned || f.step === null) return
    if (errorCode !== undefined && isSecurityErrorCode(errorCode)) return
    const duration = bucketDuration(deps.now() - f.startedAt)
    if (duration === null) return
    const event = validateUsageEvent({
      flow,
      step: f.step,
      outcome,
      ...(errorCode !== undefined ? { errorCode } : {}),
      duration,
    })
    if (!event) return
    queue.push(event)
    if (queue.length > USAGE_BATCH_MAX_EVENTS) queue = queue.slice(-USAGE_BATCH_MAX_EVENTS)
  }

  function close(flow: UsageFlow, outcome: string, errorCode?: string): void {
    const f = open.get(flow)
    if (!f) return
    open.delete(flow)
    emit(flow, f, outcome, errorCode)
  }

  return {
    startFlow(flow) {
      if (!guarded()) return
      if (!USAGE_FLOWS.includes(flow)) return
      close(flow, 'abandon')
      open.set(flow, { startedAt: deps.now(), step: null, poisoned: false })
    },
    setStep(flow, step) {
      if (!guarded()) return
      const f = open.get(flow)
      if (!f) return
      if (!isUsageStep(flow, step)) {
        f.poisoned = true
        return
      }
      f.step = step
    },
    finishFlow(flow, outcome, errorCode) {
      if (!guarded()) return
      close(flow, outcome, errorCode)
    },
    flush(reason) {
      if (!guarded()) return
      if (reason === 'pagehide') for (const flow of [...open.keys()]) close(flow, 'abandon')
      const events = queue
      queue = []
      if (events.length === 0) return
      try {
        const body = buildUsageBatchBody(events, deps.app())
        if (body) deps.transport.send(body)
      } catch {
        // Statistics must never affect the app; the batch is simply discarded.
      }
    },
    sync() {
      guarded()
    },
  }
}
