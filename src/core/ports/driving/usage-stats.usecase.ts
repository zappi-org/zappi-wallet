import type { UsageErrorCode, UsageFlow, UsageOutcome, UsageStep } from '@/core/constants/usage-stats-allowlist'

/**
 * Anonymous per-flow-attempt statistics. Every method is a no-op while
 * collection is disabled, and never throws.
 */
export interface UsageStatsUseCase {
  startFlow(flow: UsageFlow): void
  setStep(flow: UsageFlow, step: UsageStep): void
  /** `errorCode` is only meaningful with outcome 'fail'. */
  finishFlow(flow: UsageFlow, outcome: UsageOutcome, errorCode?: UsageErrorCode): void
  /**
   * Send the finished events and clear the queue. 'hidden': open flows stay open (the
   * user may come back). 'pagehide': the page is going away, so open flows that reached
   * a step are emitted as 'abandon' first.
   */
  flush(reason: 'hidden' | 'pagehide'): void
  /** Re-check the enable conditions; drops everything if now disabled. */
  sync(): void
}
