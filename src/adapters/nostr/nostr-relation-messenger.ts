/**
 * NostrRelationMessenger — RelationMessenger adapter.
 *
 * A friend request (14470), a contact card (14471), a request for a friend's card (14473) and a payment request (14474) go out as NIP-17 gift wraps, to the
 * recipient's inbox relays: the ones in the card a friend gave me, or else their kind 10050
 * list. Accepting and sending my card are the same message on the wire, so both send the card.
 * With no relay to send to it throws NoRelaysError, and the relation service reports the message as not
 * delivered while keeping the change.
 */

import { NOSTR_KINDS } from '@/core/constants'
import { NoRelaysError } from '@/core/errors'
import { serializeContactCard, type ContactCard } from '@/core/domain/contact-card'
import type { FriendCardRepository } from '@/core/ports/driven/friend-card.repository.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { RelationMessenger } from '@/core/ports/driven/relation-messenger.port'

export class NostrRelationMessenger implements RelationMessenger {
  constructor(
    private readonly gateway: Pick<NostrGateway, 'sendGiftWrap'>,
    private readonly cards: Pick<FriendCardRepository, 'get'>,
    private readonly buildCard: () => ContactCard,
    /** Where a key is reached when its card does not say: the relays of their published inbox list. */
    private readonly findRelays: (pubkey: string, hints?: string[]) => Promise<string[]>,
    private readonly now: () => number = Date.now,
  ) {}

  sendRequest(pubkey: string, hints?: string[]): Promise<void> {
    // A request says nothing but "I would like to be friends": no card goes to someone who has not agreed,
    // and it goes to their npub, since a card left over from an earlier friendship may name a key they dropped.
    return this.send(pubkey, NOSTR_KINDS.FRIEND_REQUEST, '', false, hints)
  }

  sendAccept(pubkey: string): Promise<void> {
    return this.sendCard(pubkey)
  }

  sendCard(pubkey: string): Promise<void> {
    return this.send(pubkey, NOSTR_KINDS.CONTACT_CARD, serializeContactCard(this.buildCard()))
  }

  requestCard(pubkey: string): Promise<void> {
    return this.send(pubkey, NOSTR_KINDS.CARD_REQUEST, serializeContactCard(this.buildCard()))
  }

  sendPaymentRequest(pubkey: string, creq: string): Promise<void> {
    return this.send(pubkey, NOSTR_KINDS.PAYMENT_REQUEST, creq)
  }

  private async send(pubkey: string, kind: number, content: string, useInboxKey = true, hints?: string[]): Promise<void> {
    const card = (await this.cards.get(pubkey))?.card
    const held = card?.relays ?? []
    // The key a friend asked to be written to, while their card is good; else their npub.
    // shortcut: the 10050 fallback below also writes to the card's key, as the card is what named it.
    const to = useInboxKey && card && card.expiresAt > this.now() && card.inboxPub ? card.inboxPub : pubkey
    let heldFailure: unknown
    if (held.length > 0) {
      try {
        await this.gateway.sendGiftWrap({ recipientPubkey: to, content, relays: held, kind })
        return
      } catch (error) {
        // Their card's relays are down or gone: try the list they publish.
        heldFailure = error
      }
    }
    const relays = await this.findRelays(pubkey, hints)
    // Their card did name relays, so "not found" would be untrue: the send itself failed.
    if (relays.length === 0) throw heldFailure instanceof Error ? heldFailure : new NoRelaysError()
    await this.gateway.sendGiftWrap({ recipientPubkey: to, content, relays, kind })
  }

}
