/**
 * Composition root for the friend relations: the service, the messenger that sends its
 * messages over Nostr, and the store of cards friends sent.
 */

import { NostrRelationMessenger } from '@/adapters/nostr/nostr-relation-messenger'
import { DexieFriendCardRepository } from '@/adapters/storage/dexie/dexie-friend-card.repository'
import { DexieRelationRepository } from '@/adapters/storage/dexie/dexie-relation.repository'
import { buildContactCard } from '@/core/domain/contact-card'
import type { EventBus } from '@/core/events/event-bus'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'
import { RelationService } from '@/core/services/relation.service'

export function createRelation(deps: {
  nostrGateway: Pick<NostrGateway, 'sendGiftWrap' | 'queryEvents'>
  eventBus: EventBus
  /** The mints and relays I use now; the card I send is made from them each time. */
  getSettings: () => { mints: string[]; relays: string[] }
}): { relation: RelationUseCase; friendCards: DexieFriendCardRepository; messenger: NostrRelationMessenger } {
  const friendCards = new DexieFriendCardRepository()
  const messenger = new NostrRelationMessenger(deps.nostrGateway, friendCards, () =>
    buildContactCard(deps.getSettings(), Date.now()),
  )
  const relation = new RelationService(new DexieRelationRepository(), messenger, {
    eventBus: deps.eventBus,
    cards: friendCards,
  })
  return { relation, friendCards, messenger }
}
