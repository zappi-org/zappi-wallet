/**
 * CardRequestHandler — a friend asks for my card (kind 14473), usually because they restored
 * their wallet and lost the cards they held. Their message carries their current card, which is
 * kept (it has the relays to answer to), and I answer with mine.
 *
 * Only a friend gets an answer: my mints and relays are not for anyone who asks. The answer is a
 * plain card (14471), which a friend takes as a card and does not answer again, so the exchange
 * ends after these two messages.
 *
 * shortcut: a friend can ask as often as they like and each ask is answered once, add a
 * per-friend delay if a friend is ever found asking in a loop.
 */

import { NOSTR_KINDS } from '@/core/constants'
import { parseContactCard } from '@/core/domain/contact-card'
import type { FriendCardRepository } from '@/core/ports/driven/friend-card.repository.port'
import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import type { RelationMessenger } from '@/core/ports/driven/relation-messenger.port'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'

const PUBKEY = /^[0-9a-f]{64}$/

export class CardRequestHandler {
  constructor(
    private readonly relation: Pick<RelationUseCase, 'get'>,
    private readonly cards: Pick<FriendCardRepository, 'saveIfNewer'>,
    private readonly messenger: Pick<RelationMessenger, 'sendCard'>,
    private readonly processedStore: ProcessedStore,
    private readonly now: () => number = Date.now,
  ) {}

  matches(msg: UnwrappedMessage): boolean {
    return msg.kind === NOSTR_KINDS.CARD_REQUEST && PUBKEY.test(msg.sender)
  }

  async handle(msg: UnwrappedMessage): Promise<void> {
    const existing = await this.processedStore.findById(msg.eventId)
    if (existing && (existing.result === 'success' || existing.result === 'skipped')) return

    const now = this.now()
    const parsed = parseContactCard(msg.content, now)
    if (!parsed.ok || (await this.relation.get(msg.sender))?.state !== 'friend') {
      return this.record(msg, 'skipped', now)
    }

    await this.cards.saveIfNewer(msg.sender, parsed.value, now)
    try {
      await this.messenger.sendCard(msg.sender)
    } catch {
      // Left pending: the request comes round again on a sync and my card goes out then.
      return this.record(msg, 'pending', now)
    }
    await this.record(msg, 'success', now)
  }

  private record(msg: UnwrappedMessage, result: 'success' | 'skipped' | 'pending', now: number): Promise<void> {
    return this.processedStore.save({ externalId: msg.eventId, processedAt: now, result })
  }
}
