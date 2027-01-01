/**
 * Two devices, real handlers + relation service + messenger + router, one in-memory relay.
 * Pins the whole add-a-friend exchange, above all that the two sides stop after trading
 * one card each instead of answering each other's cards forever.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { nip19 } from 'nostr-tools'
import { TokenCodecAdapter } from '@/adapters/codec/token-codec.adapter'
import { FriendPaymentRequestHandler } from '@/adapters/nostr/friend-payment-request-handler'
import { PaymentDelivery } from '@/composition/payment-delivery'
import { FriendPaymentRequestSender } from '@/core/services/friend-payment-request-sender.service'
import { PaymentRequestService } from '@/core/services/payment-request.service'
import { FriendPaymentRequestService } from '@/core/services/friend-payment-request.service'
import type { IncomingPaymentRequest } from '@/core/domain/friend-payment-request'
import { CardRequestHandler } from '@/adapters/nostr/card-request-handler'
import { ContactCardHandler } from '@/adapters/nostr/contact-card-handler'
import { NostrRelationMessenger } from '@/adapters/nostr/nostr-relation-messenger'
import { RelationMessageHandler } from '@/adapters/nostr/relation-message-handler'
import { createIncomingRouter, createSeenFallback } from '@/composition/incoming-subscription'
import { NOSTR_KINDS } from '@/core/constants'
import { buildContactCard, type ContactCard, type StoredFriendCard } from '@/core/domain/contact-card'
import type { Relation, RelationState } from '@/core/domain/relation'
import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { ProcessedRecord } from '@/core/types'
import { RelationService } from '@/core/services/relation.service'
import { findInboxRelays } from '@/core/services/inbox-relay-finder'

const ALICE = 'a'.repeat(64)
const BOB = 'b'.repeat(64)

class Device {
  readonly relations = new Map<string, Relation>()
  readonly cards = new Map<string, StoredFriendCard>()
  readonly processed = new Map<string, ProcessedRecord>()
  readonly paymentRequests = new Map<string, IncomingPaymentRequest>()
  readonly requestService: FriendPaymentRequestService
  readonly requester: FriendPaymentRequestSender
  readonly receiveRequests: { id: string; ecashRequest?: string; ecashRequestId?: string; accountId: string; expiresAt?: number }[] = []
  readonly service: RelationService
  readonly route: (msg: UnwrappedMessage, ctx: { source: 'live' | 'recovery' }) => Promise<void>

  constructor(readonly pubkey: string, relay: Relay, mint: string) {
    const repo = {
      get: async (p: string) => this.relations.get(p) ?? null,
      list: async () => [...this.relations.values()],
      listByState: async (s: RelationState) => [...this.relations.values()].filter((r) => r.state === s),
      update: async <T>(p: string, change: (c: Relation | null) => { save?: Relation; result: T }) => {
        const { save, result } = change(this.relations.get(p) ?? null)
        if (save) this.relations.set(p, { ...save })
        return result
      },
    }
    const cards = {
      get: async (p: string) => this.cards.get(p) ?? null,
      delete: async (p: string) => void this.cards.delete(p),
      saveIfNewer: async (p: string, card: ContactCard, receivedAt: number) => {
        const held = this.cards.get(p)
        if (held && held.card.seq >= card.seq) return false
        this.cards.set(p, { pubkey: p, card, receivedAt })
        return true
      },
    }
    const processedStore = {
      findById: async (id: string) => this.processed.get(id) ?? null,
      save: async (r: ProcessedRecord) => void this.processed.set(r.externalId, r),
    }
    const gateway = {
      queryEvents: async () => (relay.noLists ? [] : [{ created_at: 1, tags: [['relay', `wss://${pubkey.slice(0, 4)}.example`]] }]),
      queryEventsFrom: async () => [],
      sendGiftWrap: async (p: { recipientPubkey: string; content: string; kind?: number }) => {
        relay.post(p.recipientPubkey, { content: p.content, sender: pubkey, kind: p.kind ?? NOSTR_KINDS.PRIVATE_DM })
        return {}
      },
    }
    const messenger = new NostrRelationMessenger(
      gateway as never,
      cards,
      () => buildContactCard({ mints: [mint], relays: [`wss://${pubkey.slice(0, 4)}.example`] }, relay.clock),
      (pk) => findInboxRelays(gateway as never, pk),
    )
    this.service = new RelationService(repo, messenger, { now: () => relay.clock, cards })
    this.requestService = new FriendPaymentRequestService(
      {
        addIfNew: async (r) => (this.paymentRequests.has(r.id) ? false : (this.paymentRequests.set(r.id, r), true)),
        get: async (id) => this.paymentRequests.get(id) ?? null,
        listByStatus: async (s) => [...this.paymentRequests.values()].filter((r) => r.status === s),
        settle: async (id, to) => {
          const held = this.paymentRequests.get(id)
          if (!held || held.status !== 'pending') return false
          this.paymentRequests.set(id, { ...held, status: to })
          return true
        },
        reopen: async (id) => {
          const held = this.paymentRequests.get(id)
          if (!held || held.status !== 'declined') return false
          this.paymentRequests.set(id, { ...held, status: 'pending' })
          return true
        },
      },
      new TokenCodecAdapter(),
      { now: () => relay.clock },
    )
    this.requester = new FriendPaymentRequestSender(
      this.service,
      messenger,
      new PaymentRequestService(new TokenCodecAdapter(), vi.fn() as never),
      {
        create: async (p) => { const row = { id: `rr-${this.receiveRequests.length + 1}`, ...p }; this.receiveRequests.push(row); return row as never },
        cancel: async (id) => void this.receiveRequests.splice(this.receiveRequests.findIndex((r) => r.id === id), 1),
      },
      { encodeNprofile: (key: string, relays: string[]) => nip19.nprofileEncode({ pubkey: key, relays }) } as never,
      () => ({ pubkey, relays: [`wss://${pubkey.slice(0, 4)}.example`] }),
      { now: () => relay.clock },
    )
    const paymentRequestHandler = new FriendPaymentRequestHandler(this.service, this.requestService, processedStore as never, () => relay.clock)
    const relationHandler = new RelationMessageHandler(this.service, processedStore as never)
    const cardHandler = new ContactCardHandler(this.service, cards, processedStore as never, () => relay.clock)
    const cardRequestHandler = new CardRequestHandler(this.service, cards, messenger, processedStore as never, () => relay.clock)
    this.route = createIncomingRouter(
      [
        { matches: (m) => relationHandler.matches(m), handle: (m) => relationHandler.handle(m) },
        { matches: (m) => cardHandler.matches(m), handle: (m) => cardHandler.handle(m) },
        { matches: (m) => cardRequestHandler.matches(m), handle: (m) => cardRequestHandler.handle(m) },
        { matches: (m) => paymentRequestHandler.matches(m), handle: (m) => paymentRequestHandler.handle(m) },
      ],
      createSeenFallback(processedStore as never),
    )
  }
  state(of: string) { return this.relations.get(of)?.state }
}

class Relay {
  clock = 1_700_000_000_000
  /** When true nobody has a published relay list, so only the relays in a card are known. */
  noLists = false
  sent: { to: string; kind: number }[] = []
  private queue: { to: string; msg: UnwrappedMessage }[] = []
  private n = 0
  devices = new Map<string, Device>()

  post(to: string, m: { content: string; sender: string; kind: number }) {
    this.sent.push({ to, kind: m.kind })
    this.queue.push({ to, msg: { eventId: `ev-${++this.n}`, content: m.content, sender: m.sender, kind: m.kind, createdAt: this.clock } })
  }
  /** Delivers everything, and whatever it causes, but gives up after 50 so a loop fails the test instead of hanging it. */
  async drain() {
    let guard = 0
    while (this.queue.length > 0 && guard++ < 50) {
      const next = this.queue.shift()!
      await this.devices.get(next.to)!.route(next.msg, { source: 'live' })
    }
    expect(guard).toBeLessThan(50)
  }
  tick(ms = 2000) { this.clock += ms }
}

describe('adding a friend, end to end', () => {
  let relay: Relay
  let alice: Device
  let bob: Device

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    relay = new Relay()
    alice = new Device(ALICE, relay, 'https://alice-mint.example')
    bob = new Device(BOB, relay, 'https://bob-mint.example')
    relay.devices = new Map([[ALICE, alice], [BOB, bob]])
  })

  it('I ask, they accept: both become friends, each holds the other’s card, and it stops there', async () => {
    await alice.service.act(BOB, 'request')
    await relay.drain()
    expect(bob.state(ALICE)).toBe('incoming')
    expect(alice.state(BOB)).toBe('outgoing')

    relay.tick()
    await bob.service.act(ALICE, 'accept')
    await relay.drain()

    expect(alice.state(BOB)).toBe('friend')
    expect(bob.state(ALICE)).toBe('friend')
    expect(alice.cards.get(BOB)?.card.mints).toEqual(['https://bob-mint.example'])
    expect(bob.cards.get(ALICE)?.card.mints).toEqual(['https://alice-mint.example'])
    expect(relay.sent.map((s) => s.kind)).toEqual([
      NOSTR_KINDS.FRIEND_REQUEST, NOSTR_KINDS.CONTACT_CARD, NOSTR_KINDS.CONTACT_CARD,
    ])
  })

  it('the accept is answered even when nobody publishes a relay list: the card they sent says where to reply', async () => {
    await alice.service.act(BOB, 'request')
    await relay.drain()
    relay.tick()
    await bob.service.act(ALICE, 'accept')
    relay.noLists = true

    await relay.drain()

    expect(alice.state(BOB)).toBe('friend')
    expect(bob.cards.get(ALICE)?.card.mints).toEqual(['https://alice-mint.example'])
  })

  it('a request that took days to arrive ends on the same day for both', async () => {
    await alice.service.act(BOB, 'request')
    relay.tick(5 * 24 * 60 * 60 * 1000)
    await relay.drain()
    relay.tick(2 * 24 * 60 * 60 * 1000)

    await alice.service.expireStaleRequests()
    await bob.service.expireStaleRequests()

    expect(alice.state(BOB)).toBe('none')
    expect(bob.state(ALICE)).toBe('none')
  })

  describe('a device restored from the backup', () => {
    const befriend = async () => {
      await alice.service.act(BOB, 'request')
      await relay.drain()
      relay.tick()
      await bob.service.act(ALICE, 'accept')
      await relay.drain()
    }

    it('asks its friends for their cards, gets them, and the exchange stops there', async () => {
      await befriend()
      alice.cards.clear() // the relations came back with the backup, the cards did not
      relay.sent = []
      relay.tick()

      expect(await alice.service.requestMissingCards()).toBe(1)
      await relay.drain()

      expect(alice.cards.get(BOB)?.card.mints).toEqual(['https://bob-mint.example'])
      expect(bob.cards.get(ALICE)?.card.seq).toBe(relay.clock)
      expect(relay.sent.map((s) => s.kind)).toEqual([NOSTR_KINDS.CARD_REQUEST, NOSTR_KINDS.CONTACT_CARD])
    })

    it('does not ask again once the card is back, or while the friend stays silent', async () => {
      await befriend()
      alice.cards.clear()
      await alice.service.requestMissingCards()

      expect(await alice.service.requestMissingCards()).toBe(0)
      await relay.drain()
      expect(await alice.service.requestMissingCards()).toBe(0)
    })

    it('is answered by nobody who is not my friend', async () => {
      await alice.service.act(BOB, 'request')
      await relay.drain()
      relay.sent = []

      relay.post(BOB, { content: JSON.stringify(buildContactCard({ mints: [], relays: [] }, relay.clock)), sender: ALICE, kind: NOSTR_KINDS.CARD_REQUEST })
      await relay.drain()

      expect(relay.sent.filter((s) => s.kind === NOSTR_KINDS.CONTACT_CARD)).toHaveLength(0)
    })
  })

  describe('a payment request', () => {
    const codec = new TokenCodecAdapter()
    const creqFrom = (hex: string, amount = 50) =>
      codec.createNostrPaymentRequest({ amount, unit: 'sat', mints: ['https://alice-mint.example'], pubkey: nip19.nprofileEncode({ pubkey: hex, relays: [] }), description: 'dinner' })

    const befriend = async () => {
      await alice.service.act(BOB, 'request')
      await relay.drain()
      relay.tick()
      await bob.service.act(ALICE, 'accept')
      await relay.drain()
    }

    it('asking a friend to pay reaches their pending list and waits as one of my receive requests', async () => {
      await befriend()

      const asked = await alice.requester.request(BOB, { amount: 42, mintUrl: 'https://alice-mint.example', description: ' pizza ' })
      await relay.drain()

      expect(asked.ok).toBe(true)
      const requestId = asked.ok ? asked.value.requestId : ''
      expect(alice.receiveRequests).toHaveLength(1)
      expect(alice.receiveRequests[0]).toMatchObject({ accountId: 'https://alice-mint.example', ecashRequestId: requestId })
      const [pending] = await bob.requestService.listPending()
      expect(pending).toMatchObject({ from: ALICE, requestId, amount: 42, description: 'pizza', mints: ['https://alice-mint.example'], status: 'pending' })
    })

    it('when I pay a friend’s request through the real delivery, that request is marked paid', async () => {
      await befriend()
      const made = creqFrom(ALICE, 30)
      relay.post(BOB, { content: made.request, sender: ALICE, kind: NOSTR_KINDS.PAYMENT_REQUEST })
      await relay.drain()
      const delivery = new PaymentDelivery(
        { send: async () => ({ success: true }) },
        (async () => ({})) as never,
        ({ recipient, requestId }) => bob.requestService.markPaidByPayment(recipient, requestId),
      )

      const result = await delivery.deliverToken({ token: 'cashuAtoken', parsedRequest: new TokenCodecAdapter().decodePaymentRequest(made.request) })
      await new Promise((r) => setTimeout(r, 0))

      expect(result).toEqual({ success: true, transportUsed: 'nostr' })
      expect(await bob.requestService.listPending()).toEqual([])
      expect(bob.paymentRequests.get(`${ALICE}:${made.id}`)?.status).toBe('paid')
    })

    it('a friend’s creq lands in my pending list, ready to pay', async () => {
      await befriend()
      const made = creqFrom(ALICE)

      relay.post(BOB, { content: made.request, sender: ALICE, kind: NOSTR_KINDS.PAYMENT_REQUEST })
      await relay.drain()

      const [pending] = await bob.requestService.listPending()
      expect(pending).toMatchObject({ from: ALICE, requestId: made.id, amount: 50, description: 'dinner', status: 'pending', creq: made.request })
    })

    it('is not kept from someone who is not my friend', async () => {
      relay.post(BOB, { content: creqFrom(ALICE).request, sender: ALICE, kind: NOSTR_KINDS.PAYMENT_REQUEST })
      await relay.drain()

      expect(bob.paymentRequests.size).toBe(0)
    })

    it('is not kept when it would pay someone other than the friend who sent it', async () => {
      await befriend()

      relay.post(BOB, { content: creqFrom('d'.repeat(64)).request, sender: ALICE, kind: NOSTR_KINDS.PAYMENT_REQUEST })
      await relay.drain()

      expect(bob.paymentRequests.size).toBe(0)
    })

    it('is kept once when the same message comes twice', async () => {
      await befriend()
      const made = creqFrom(ALICE)

      relay.post(BOB, { content: made.request, sender: ALICE, kind: NOSTR_KINDS.PAYMENT_REQUEST })
      relay.post(BOB, { content: made.request, sender: ALICE, kind: NOSTR_KINDS.PAYMENT_REQUEST })
      await relay.drain()

      expect(bob.paymentRequests.size).toBe(1)
    })
  })

  it('we ask each other at the same time: we are friends, trade cards once each and stop', async () => {
    await alice.service.act(BOB, 'request')
    relay.tick()
    await bob.service.act(ALICE, 'request')
    await relay.drain()

    expect(alice.state(BOB)).toBe('friend')
    expect(bob.state(ALICE)).toBe('friend')
    expect(alice.cards.has(BOB)).toBe(true)
    expect(bob.cards.has(ALICE)).toBe(true)
    expect(relay.sent.filter((s) => s.kind === NOSTR_KINDS.CONTACT_CARD).length).toBeLessThanOrEqual(2)
  })

  it('a card from someone I never asked is not kept', async () => {
    relay.post(ALICE, { content: JSON.stringify(buildContactCard({ mints: [], relays: [] }, relay.clock)), sender: BOB, kind: NOSTR_KINDS.CONTACT_CARD })
    await relay.drain()

    expect(alice.cards.size).toBe(0)
    expect(alice.state(BOB)).toBeUndefined()
  })

  it('unfriending forgets the card', async () => {
    await alice.service.act(BOB, 'request')
    await relay.drain()
    relay.tick()
    await bob.service.act(ALICE, 'accept')
    await relay.drain()

    await alice.service.act(BOB, 'unfriend')

    expect(alice.cards.has(BOB)).toBe(false)
    expect(bob.cards.has(ALICE)).toBe(true)
  })
})
