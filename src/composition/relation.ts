/**
 * Composition root for the friend relations: the service, the messenger that sends its
 * messages over Nostr, and the store of cards friends sent.
 */

import { NostrRelationMessenger } from '@/adapters/nostr/nostr-relation-messenger'
import { DexieRelationRepository } from '@/adapters/storage/dexie/dexie-relation.repository'
import { buildContactCard } from '@/core/domain/contact-card'
import type { EventBus } from '@/core/events/event-bus'
import type { FriendCardRepository } from '@/core/ports/driven/friend-card.repository.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'
import { findInboxRelays } from '@/core/services/inbox-relay-finder'
import { RelationService } from '@/core/services/relation.service'

export function createRelation(deps: {
  nostrGateway: Pick<NostrGateway, 'sendGiftWrap' | 'queryEvents' | 'queryEventsFrom'>
  eventBus: EventBus
  /** The mints and relays I use now; the card I send is made from them each time. */
  getSettings: () => { mints: string[]; relays: string[]; pushTarget?: string }
  /** Public half of the key friends may write to; left out of the card when there is none. */
  getInboxPub?: () => string | undefined
  /** Public half of the key friends seal push text to; left out of the card when there is none. */
  getNotifyPub?: () => string | undefined
  friendCards: FriendCardRepository
}): { relation: RelationUseCase; messenger: NostrRelationMessenger } {
  const { friendCards } = deps
  const messenger = new NostrRelationMessenger(
    deps.nostrGateway,
    friendCards,
    () => buildContactCard({ ...deps.getSettings(), inboxPub: deps.getInboxPub?.(), notifyPub: deps.getNotifyPub?.() }, Date.now()),
    (pubkey, hints) => findInboxRelays(deps.nostrGateway, pubkey, { hints, theirRelays: true }),
  )
  const relation = new RelationService(new DexieRelationRepository(), messenger, {
    eventBus: deps.eventBus,
    cards: friendCards,
  })
  return { relation, messenger }
}
