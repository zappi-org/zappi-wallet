import type { IncomingPaymentRequest, PaymentRequestStatus } from '@/core/domain/friend-payment-request'

export interface FriendPaymentRequestRepository {
  /** Keeps `request` unless one with its id is already held, in one transaction. Returns whether it was kept. */
  addIfNew(request: IncomingPaymentRequest): Promise<boolean>
  get(id: string): Promise<IncomingPaymentRequest | null>
  /** Newest first. */
  listByStatus(status: PaymentRequestStatus): Promise<IncomingPaymentRequest[]>
  /** Moves a request that is still pending to `to`, in one transaction. Returns whether it was pending. */
  settle(id: string, to: Exclude<PaymentRequestStatus, 'pending'>): Promise<boolean>
  /** Moves a request that was declined back to pending, in one transaction. Returns whether it was declined. */
  reopen(id: string): Promise<boolean>
}
