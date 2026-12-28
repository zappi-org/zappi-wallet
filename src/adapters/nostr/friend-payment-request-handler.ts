/**
 * FriendPaymentRequestHandler — a friend asks me to pay (kind 14474).
 *
 * Only a friend is heard: anyone else asking for money is dropped without a trace. What counts as
 * a request that can be kept is decided by the service; here a request that is refused for good
 * (bad creq, someone else's address, a full inbox) is recorded as skipped so it is not tried again.
 */

import { NOSTR_KINDS } from '@/core/constants'
import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import type { FriendPaymentRequestUseCase } from '@/core/ports/driving/friend-payment-request.usecase'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'

const PUBKEY = /^[0-9a-f]{64}$/

export class FriendPaymentRequestHandler {
  constructor(
    private readonly relation: Pick<RelationUseCase, 'get'>,
    private readonly requests: Pick<FriendPaymentRequestUseCase, 'receive'>,
    private readonly processedStore: ProcessedStore,
    private readonly now: () => number = Date.now,
  ) {}

  matches(msg: UnwrappedMessage): boolean {
    return msg.kind === NOSTR_KINDS.PAYMENT_REQUEST && PUBKEY.test(msg.sender)
  }

  async handle(msg: UnwrappedMessage): Promise<void> {
    const existing = await this.processedStore.findById(msg.eventId)
    if (existing && (existing.result === 'success' || existing.result === 'skipped')) return

    // shortcut: a request that arrives before the friendship is restored is dropped for good, so a request sent before a restore finishes is lost; the friend can send it again.
    if ((await this.relation.get(msg.sender))?.state !== 'friend') return this.record(msg, 'skipped')

    const received = await this.requests.receive(msg.sender, msg.content, msg.createdAt)
    if (received.ok || received.error === 'duplicate') return this.record(msg, 'success')
    // A full inbox or a clock that is behind may be fine on the next sync; the rest is refused for good.
    await this.record(msg, received.error === 'full' || received.error === 'not-yet' ? 'failed' : 'skipped')
  }

  private record(msg: UnwrappedMessage, result: 'success' | 'skipped' | 'failed'): Promise<void> {
    return this.processedStore.save({ externalId: msg.eventId, processedAt: this.now(), result })
  }
}
