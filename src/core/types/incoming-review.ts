import type { ValidatedCashuToken } from '@/core/domain/input-types'

export interface PendingIncomingReview {
  externalId: string
  token: ValidatedCashuToken
  queuedAt: number
  requestId?: string
  senderPubkey?: string
  txId?: string
  source: 'gift-wrap' | 'recovery'
  /** Kept for later by the user: out of the modal and the count, never taken on its own, never trimmed. */
  held?: boolean
}

export type ReviewOutcome = 'received' | 'deleted'

/** What stays of a review once it is closed: no token, so no money. */
export interface ClosedIncomingReview {
  externalId: string
  mintUrl: string
  amount: PendingIncomingReview['token']['amount']
  memo?: string
  senderPubkey?: string
  queuedAt: number
  closedAt: number
  outcome: ReviewOutcome
}
