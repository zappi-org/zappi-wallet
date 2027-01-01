import type { ClosedIncomingReview, PendingIncomingReview, ReviewOutcome } from '@/core/types'

/**
 * Review queue for incoming payments that wait for the user's say.
 *
 * Persistence contract: enqueue resolves only after durable storage completes — the
 * caller (receiver/recovery) must mark processed **after** enqueue succeeds so no token
 * is lost across a crash. externalId is the PK, so duplicate enqueues are idempotent.
 */
export interface IncomingReviewQueue {
  /** Past the waiting limit the oldest waiting reviews are closed as deleted (a held one is never). */
  enqueue(review: PendingIncomingReview): Promise<void>
  /** Waiting and held reviews, for boot hydration (queuedAt ascending) */
  listAll(): Promise<PendingIncomingReview[]>
  /** For drainReviewQueue — query includes trailing-slash variants */
  listByMint(mintUrl: string): Promise<PendingIncomingReview[]>
  /**
   * The review leaves the queue (no-op if absent) and a record without the token goes to the
   * history, so it can be listed after the money is gone.
   */
  close(externalId: string, outcome: ReviewOutcome): Promise<void>
  /** Keep it for later: out of the modal and the count, never taken on its own. No-op if absent. */
  hold(externalId: string): Promise<void>
  /** Closed reviews, newest first. */
  listClosed(): Promise<ClosedIncomingReview[]>
}
