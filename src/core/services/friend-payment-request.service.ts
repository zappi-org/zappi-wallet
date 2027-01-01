/**
 * FriendPaymentRequestService — requests to pay that friends sent me.
 *
 * The message is only a creq in a gift wrap; paying it is the ordinary send flow. This keeps
 * the list, so a request does not vanish with the message and I can pay, decline or let it lapse.
 * The sender must already be a friend: the handler checks that before it gets here.
 */

import { PAYMENT_REQUEST } from '@/core/constants'
import { pubkeyOfNostrTarget, readPaymentRequest, type IncomingPaymentRequest } from '@/core/domain/friend-payment-request'
import { Err, Ok, type Result } from '@/core/domain/result'
import { RELATION_FUTURE_TOLERANCE_MS } from '@/core/domain/relation'
import type { EventBus } from '@/core/events/event-bus'
import type { FriendPaymentRequestRepository } from '@/core/ports/driven/friend-payment-request.repository.port'
import type { TokenCodec } from '@/core/ports/driven/token-codec.port'
import type {
  FriendPaymentRequestUseCase,
  ReceivePaymentRequestError,
} from '@/core/ports/driving/friend-payment-request.usecase'

/** The inbox history shows this many of the newest ended requests. */
const ENDED_LIMIT = 50

export interface FriendPaymentRequestServiceOptions {
  now?: () => number
  eventBus?: Pick<EventBus, 'emit'>
}

export class FriendPaymentRequestService implements FriendPaymentRequestUseCase {
  private readonly now: () => number
  private readonly eventBus?: Pick<EventBus, 'emit'>

  constructor(
    private readonly repo: FriendPaymentRequestRepository,
    private readonly codec: Pick<TokenCodec, 'decodePaymentRequest'>,
    options: FriendPaymentRequestServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.eventBus = options.eventBus
  }

  async receive(
    from: string,
    content: unknown,
    sentAt: number,
  ): Promise<Result<IncomingPaymentRequest, ReceivePaymentRequestError>> {
    const now = this.now()
    // A date far ahead would keep the request alive for ever.
    if (sentAt > now + RELATION_FUTURE_TOLERANCE_MS) return Err('not-yet')
    const expiresAt = sentAt + PAYMENT_REQUEST.TTL_MS
    if (expiresAt <= now) return Err('expired')

    const read = readPaymentRequest(content, from, (creq) => this.codec.decodePaymentRequest(creq))
    if (!read.ok) return read

    const id = `${from}:${read.value.requestId}`
    // A request I already hold is a repeat even when the inbox is full.
    if (await this.repo.get(id)) return Err('duplicate')
    const waiting = (await this.repo.listByStatus('pending')).filter((r) => r.from === from)
    // shortcut: two messages handled at once can both pass this count, so a friend may exceed the limit by a few; upgrade if that matters.
    if (waiting.length >= PAYMENT_REQUEST.PENDING_PER_FRIEND) return Err('full')

    const request: IncomingPaymentRequest = {
      ...read.value,
      id,
      from,
      sentAt,
      receivedAt: now,
      expiresAt,
      status: 'pending',
    }
    if (!(await this.repo.addIfNew(request))) return Err('duplicate')
    this.eventBus?.emit({ type: 'payment-request:received', payload: { id: request.id, from } })
    return Ok(request)
  }

  async listPending(): Promise<IncomingPaymentRequest[]> {
    const now = this.now()
    return (await this.repo.listByStatus('pending')).filter((r) => r.expiresAt > now)
  }

  async listEnded(): Promise<IncomingPaymentRequest[]> {
    const now = this.now()
    const [pending, paid, declined, expired] = await Promise.all(
      (['pending', 'paid', 'declined', 'expired'] as const).map((status) => this.repo.listByStatus(status)),
    )
    const lapsed = pending.filter((r) => r.expiresAt <= now).map((r): IncomingPaymentRequest => ({ ...r, status: 'expired' }))
    return [...lapsed, ...paid, ...declined, ...expired]
      .sort((a, b) => b.receivedAt - a.receivedAt)
      .slice(0, ENDED_LIMIT)
  }

  get(id: string): Promise<IncomingPaymentRequest | null> {
    return this.repo.get(id)
  }

  markPaid(id: string): Promise<boolean> {
    return this.settle(id, 'paid')
  }

  markPaidByPayment(recipient: string, requestId: string): Promise<boolean> {
    const friend = /^[0-9a-f]{64}$/i.test(recipient) ? recipient.toLowerCase() : pubkeyOfNostrTarget(recipient)
    return friend ? this.markPaid(`${friend}:${requestId}`) : Promise.resolve(false)
  }

  async decline(id: string): Promise<boolean> {
    // Clearing one that had already run out leaves it as "expired", which is what it was.
    const held = await this.repo.get(id)
    return this.settle(id, held && held.expiresAt <= this.now() ? 'expired' : 'declined')
  }

  async reopen(id: string): Promise<boolean> {
    const held = await this.repo.get(id)
    // A request whose time ran out while it was gone stays gone: it would only come back to lapse.
    if (!held || held.status !== 'declined' || held.expiresAt <= this.now()) return false
    return this.changed(id, await this.repo.reopen(id))
  }

  private async settle(id: string, status: 'paid' | 'declined' | 'expired'): Promise<boolean> {
    return this.changed(id, await this.repo.settle(id, status))
  }

  /** Announces the change once it took; passes `done` through. */
  private changed(id: string, done: boolean): boolean {
    if (done) this.eventBus?.emit({ type: 'payment-request:changed', payload: { id } })
    return done
  }

  async expireStale(): Promise<number> {
    const now = this.now()
    let ended = 0
    for (const request of await this.repo.listByStatus('pending')) {
      if (request.expiresAt > now) continue
      if (await this.settle(request.id, 'expired')) ended++
    }
    return ended
  }
}
