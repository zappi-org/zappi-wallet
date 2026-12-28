/**
 * Composition root for the payment requests friends send me.
 */

import { DexieFriendPaymentRequestRepository } from '@/adapters/storage/dexie/dexie-friend-payment-request.repository'
import type { EventBus } from '@/core/events/event-bus'
import type { TokenCodec } from '@/core/ports/driven/token-codec.port'
import type { FriendPaymentRequestUseCase } from '@/core/ports/driving/friend-payment-request.usecase'
import { FriendPaymentRequestService } from '@/core/services/friend-payment-request.service'

export function createFriendPaymentRequests(deps: {
  tokenCodec: Pick<TokenCodec, 'decodePaymentRequest'>
  eventBus: EventBus
}): FriendPaymentRequestUseCase {
  return new FriendPaymentRequestService(new DexieFriendPaymentRequestRepository(), deps.tokenCodec, {
    eventBus: deps.eventBus,
  })
}
