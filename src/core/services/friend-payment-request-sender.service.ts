/**
 * FriendPaymentRequestSender — asks a friend to pay me.
 *
 * It makes an ecash payment request (creq) that pays my own Nostr key, records it as one of my
 * receive requests, and sends it to the friend. The friend's payment then carries the creq's
 * id, which is how an incoming token is matched to the request that asked for it.
 */

import { PAYMENT_REQUEST } from '@/core/constants'
import { sat } from '@/core/domain/amount'
import { PAYMENT_REQUEST_LIMITS } from '@/core/domain/friend-payment-request'
import { Err, Ok, type Result } from '@/core/domain/result'
import type { RelationMessenger } from '@/core/ports/driven/relation-messenger.port'
import type { CryptoUseCase } from '@/core/ports/driving/crypto.usecase'
import type {
  FriendPaymentRequestSenderUseCase,
  RequestPaymentError,
} from '@/core/ports/driving/friend-payment-request-sender.usecase'
import type { PaymentRequestUseCase } from '@/core/ports/driving/payment-request.usecase'
import type { ReceiveRequestUseCase } from '@/core/ports/driving/receive-request.usecase'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'

export interface FriendPaymentRequestSenderOptions {
  now?: () => number
}

export class FriendPaymentRequestSender implements FriendPaymentRequestSenderUseCase {
  private readonly now: () => number

  constructor(
    private readonly relation: Pick<RelationUseCase, 'get'>,
    private readonly messenger: Pick<RelationMessenger, 'sendPaymentRequest'>,
    private readonly paymentRequest: Pick<PaymentRequestUseCase, 'createNostrPaymentRequest'>,
    private readonly receiveRequest: Pick<ReceiveRequestUseCase, 'create' | 'cancel'>,
    private readonly crypto: Pick<CryptoUseCase, 'encodeNprofile'>,
    /** My Nostr key and the relays I listen on, or null while they are not set up. */
    private readonly getIdentity: () => { pubkey: string; relays: string[] } | null,
    options: FriendPaymentRequestSenderOptions = {},
  ) {
    this.now = options.now ?? Date.now
  }

  // shortcut: nothing stops a second call from making a second request to the same friend; the screen must not allow two at once.
  async request(
    friend: string,
    params: { amount: number; mintUrl: string; description?: string },
  ): Promise<Result<{ requestId: string }, RequestPaymentError>> {
    if (!Number.isSafeInteger(params.amount) || params.amount <= 0) return Err('invalid-amount')
    // The friend drops a request whose mint is not an http(s) address, so do not make one.
    if (!/^https?:\/\/\S+$/i.test(params.mintUrl)) return Err('invalid-mint')
    if ((await this.relation.get(friend))?.state !== 'friend') return Err('not-friend')

    const identity = this.getIdentity()
    if (!identity || identity.relays.length === 0) return Err('no-identity')

    // The friend cuts a longer description and drops a request over its size limit, so cut it here too.
    const description = params.description?.trim().slice(0, PAYMENT_REQUEST_LIMITS.description) || undefined
    const { request, id } = this.paymentRequest.createNostrPaymentRequest({
      amount: params.amount,
      mints: [params.mintUrl],
      nostrTarget: this.crypto.encodeNprofile(identity.pubkey, identity.relays),
      description,
    })

    const recorded = await this.receiveRequest.create({
      accountId: params.mintUrl,
      amount: sat(params.amount),
      description,
      ecashRequest: request,
      ecashRequestId: id,
      expiresAt: this.now() + PAYMENT_REQUEST.TTL_MS,
    })

    try {
      await this.messenger.sendPaymentRequest(friend, request)
    } catch {
      // Not sent, so nobody will pay it: do not leave it waiting among my open requests.
      await this.receiveRequest.cancel(recorded.id).catch(() => undefined)
      return Err('not-delivered')
    }
    return Ok({ requestId: id })
  }
}
