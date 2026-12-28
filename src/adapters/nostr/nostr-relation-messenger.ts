/**
 * NostrRelationMessenger — RelationMessenger adapter.
 *
 * A friend request (14470), a contact card (14471), a request for a friend's card (14473) and a payment request (14474) go out as NIP-17 gift wraps, to the
 * recipient's inbox relays: the ones in the card a friend gave me, or else their kind 10050
 * list. Accepting and sending my card are the same message on the wire, so both send the card.
 * With no relay to send to it throws, and the relation service reports the message as not
 * delivered while keeping the change.
 */

import { NOSTR_KINDS } from '@/core/constants'
import { CARD_LIMITS, serializeContactCard, type ContactCard } from '@/core/domain/contact-card'
import type { FriendCardRepository } from '@/core/ports/driven/friend-card.repository.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { RelationMessenger } from '@/core/ports/driven/relation-messenger.port'

export class NostrRelationMessenger implements RelationMessenger {
  constructor(
    private readonly gateway: Pick<NostrGateway, 'sendGiftWrap' | 'queryEvents'>,
    private readonly cards: Pick<FriendCardRepository, 'get'>,
    private readonly buildCard: () => ContactCard,
    private readonly now: () => number = Date.now,
  ) {}

  sendRequest(pubkey: string): Promise<void> {
    // A request says nothing but "I would like to be friends": no card goes to someone who has not agreed,
    // and it goes to their npub, since a card left over from an earlier friendship may name a key they dropped.
    return this.send(pubkey, NOSTR_KINDS.FRIEND_REQUEST, '', false)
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

  private async send(pubkey: string, kind: number, content: string, useInboxKey = true): Promise<void> {
    const card = (await this.cards.get(pubkey))?.card
    const held = card?.relays ?? []
    // The key a friend asked to be written to, while their card is good; else their npub.
    // shortcut: the 10050 fallback below also writes to the card's key, as the card is what named it.
    const to = useInboxKey && card && card.expiresAt > this.now() && card.inboxPub ? card.inboxPub : pubkey
    if (held.length > 0) {
      try {
        await this.gateway.sendGiftWrap({ recipientPubkey: to, content, relays: held, kind })
        return
      } catch {
        // Their card's relays are down or gone: try the list they publish.
      }
    }
    const relays = await this.publishedRelays(pubkey)
    if (relays.length === 0) throw new Error('no relays to send to')
    await this.gateway.sendGiftWrap({ recipientPubkey: to, content, relays, kind })
  }

  /** From their newest 10050; the same limits as a card, since anyone can publish one. */
  private async publishedRelays(pubkey: string): Promise<string[]> {
    const lists = await this.gateway.queryEvents([{ kinds: [NOSTR_KINDS.DM_RELAY_LIST], authors: [pubkey], limit: 1 }])
    const newest = [...lists].sort((a, b) => b.created_at - a.created_at)[0]
    const wss = newest?.tags.filter((t) => t[0] === 'relay' && t[1]?.startsWith('wss://')).map((t) => t[1]) ?? []
    return wss.slice(0, CARD_LIMITS.relays)
  }
}
