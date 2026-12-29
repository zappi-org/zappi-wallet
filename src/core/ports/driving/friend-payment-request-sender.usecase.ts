import type { Result } from '@/core/domain/result'

export type RequestPaymentError =
  | 'invalid-amount'
  /** The mint is not an http(s) address. */
  | 'invalid-mint'
  /** Only a friend can be asked to pay. */
  | 'not-friend'
  /** My Nostr key or relays are not set up, so there is nowhere for the payment to come back to. */
  | 'no-identity'
  /** The request was made but could not be sent. The record is taken back; if that fails too it lapses by itself after 7 days. */
  | 'not-delivered'

export interface FriendPaymentRequestSenderUseCase {
  /**
   * Asks a friend to pay me `amount` sats, to be paid at `mintUrl`. The request waits as one of
   * my receive requests, so the friend's payment is found and settled like any other.
   * Returns the id the payment will carry.
   */
  request(
    friend: string,
    params: { amount: number; mintUrl: string; description?: string },
  ): Promise<Result<{ requestId: string }, RequestPaymentError>>
}
