import type { ValidatedCashuToken } from '@/core/domain/input-types'

export interface PendingIncomingReview {
  externalId: string
  token: ValidatedCashuToken
  queuedAt: number
  requestId?: string
  senderPubkey?: string
  txId?: string
  source: 'gift-wrap' | 'recovery'
  /**
   * Why it waits for a say. 'mint': only the mint is not trusted yet, so trusting the mint
   * settles it. 'sender': someone who is not a friend sent it, so only the user settles it.
   * Absent on rows queued before this field existed; those were all 'mint' waits.
   */
  reason?: 'mint' | 'sender'
}
