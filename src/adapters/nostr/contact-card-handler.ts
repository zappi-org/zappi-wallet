/**
 * ContactCardHandler — adapter layer.
 *
 * A contact card (rumor kind 14471) is two things by relation state, and the state decides:
 * - I asked and they answer: the card is their accept, so the relation moves to friend first
 *   and the card is kept only if it did.
 * - We are already friends: the card is an update (their reply to my card, or a refresh).
 *   It must not go back to the relation service as an accept: that would send my card again
 *   and the two sides would answer each other forever. The one exception is the card whose
 *   answer failed to go out: it is recorded `pending`, and when it comes round again it goes
 *   to the service once more, which sends my card again. One event, one resend.
 * Anyone else (no relation, a request I have not answered, blocked) gets nothing stored, so a
 * stranger cannot make me keep data.
 */

import { NOSTR_KINDS } from '@/core/constants'
import { parseContactCard } from '@/core/domain/contact-card'
import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { FriendCardRepository } from '@/core/ports/driven/friend-card.repository.port'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'

const PUBKEY = /^[0-9a-f]{64}$/

export class ContactCardHandler {
  constructor(
    private readonly relation: Pick<RelationUseCase, 'get' | 'receive'>,
    private readonly cards: Pick<FriendCardRepository, 'saveIfNewer' | 'delete'>,
    private readonly processedStore: Pick<ProcessedStore, 'findById' | 'save'>,
    private readonly now: () => number = Date.now,
  ) {}

  matches(msg: UnwrappedMessage): boolean {
    return msg.kind === NOSTR_KINDS.CONTACT_CARD && PUBKEY.test(msg.sender)
  }

  async handle(msg: UnwrappedMessage): Promise<void> {
    const existing = await this.processedStore.findById(msg.eventId)
    if (existing && (existing.result === 'success' || existing.result === 'skipped')) return
    const resend = existing?.result === 'pending'

    const now = this.now()
    const parsed = parseContactCard(msg.content, now)
    if (!parsed.ok) {
      // A card from a newer app stays `seen` so an updated app can take it on a later sync.
      await this.record(msg, parsed.error === 'newer-version' ? 'seen' : 'skipped', now)
      return
    }

    const state = (await this.relation.get(msg.sender))?.state
    if (state === 'friend' && !resend) {
      await this.cards.saveIfNewer(msg.sender, parsed.value, now)
      return this.record(msg, 'success', now)
    }
    if (state !== 'outgoing' && state !== 'friend') return this.record(msg, 'skipped', now)

    // Kept before the accept is answered: my card goes back to the relays in theirs, which
    // may be the only ones I know for them.
    await this.cards.saveIfNewer(msg.sender, parsed.value, now)
    const applied = await this.relation.receive(msg.sender, 'accept', msg.createdAt)
    if (applied.relation.state !== 'friend') {
      // The accept was too old to count (a replay): there is no friend to keep a card for.
      await this.cards.delete(msg.sender)
      return this.record(msg, 'skipped', now)
    }
    await this.record(msg, applied.delivered ? 'success' : 'pending', now)
  }

  private record(
    msg: UnwrappedMessage,
    result: 'success' | 'skipped' | 'seen' | 'pending',
    now: number,
  ): Promise<void> {
    return this.processedStore.save({ externalId: msg.eventId, processedAt: now, result })
  }
}
