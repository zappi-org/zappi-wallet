import type { IncomingPaymentRequest, PaymentRequestError } from '@/core/domain/friend-payment-request'
import type { Result } from '@/core/domain/result'

export type ReceivePaymentRequestError = PaymentRequestError | 'duplicate' | 'full'

export interface FriendPaymentRequestUseCase {
  /** A friend's message arrived. `sentAt` is the message's own time in ms. */
  receive(from: string, content: unknown, sentAt: number): Promise<Result<IncomingPaymentRequest, ReceivePaymentRequestError>>
  /** Requests waiting for me to pay or decline, newest first. A lapsed one is left out even before expireStale ends it. */
  listPending(): Promise<IncomingPaymentRequest[]>
  /**
   * Requests that are over, newest first: paid, declined, expired, and pending ones whose time ran out
   * (shown as expired before expireStale ends them). For the inbox history.
   */
  listEnded(): Promise<IncomingPaymentRequest[]>
  get(id: string): Promise<IncomingPaymentRequest | null>
  /** I paid it. Returns false when it was not pending. */
  markPaid(id: string): Promise<boolean>
  /**
   * I paid the request whose creq id is `requestId`, sent to `recipient` (the address the creq named:
   * an nprofile, npub or hex key). Marks the matching request paid; false when there is none pending.
   */
  markPaidByPayment(recipient: string, requestId: string): Promise<boolean>
  /** I said no (in the app: deleted it). Returns false when it was not pending. */
  decline(id: string): Promise<boolean>
  /** Takes back a decline. Returns false when it was not declined or its time has run out. */
  reopen(id: string): Promise<boolean>
  /** Ends requests nobody answered. Returns how many ended. */
  expireStale(): Promise<number>
}
