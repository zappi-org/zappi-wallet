import { describe, it, expect, vi } from 'vitest'
import { NostrRelationMessenger } from '@/adapters/nostr/nostr-relation-messenger'
import { NOSTR_KINDS } from '@/core/constants'
import { NoRelaysError } from '@/core/errors'
import { findInboxRelays } from '@/core/services/inbox-relay-finder'
import { CARD_LIMITS, parseContactCard, type ContactCard, type StoredFriendCard } from '@/core/domain/contact-card'

const PEER = 'b'.repeat(64)
const NOW = 1_700_000_000_000
const myCard: ContactCard = { version: 1, seq: NOW, expiresAt: NOW + 1000, mints: ['https://m.example'], relays: ['wss://mine.example'] }
const held = (relays: string[]): StoredFriendCard => ({ pubkey: PEER, receivedAt: 1, card: { ...myCard, relays } })
const dmList = (...urls: string[]) => [{ created_at: 1, tags: [...urls.map((u) => ['relay', u]), ['x', 'ignored']] }]

function setup(over: { card?: StoredFriendCard | null; lists?: unknown[] } = {}) {
  const gateway = {
    sendGiftWrap: vi.fn().mockResolvedValue({}),
    queryEvents: vi.fn().mockResolvedValue(over.lists ?? dmList('wss://dm.example')),
    queryEventsFrom: vi.fn().mockResolvedValue([]),
  }
  const cards = { get: vi.fn().mockResolvedValue(over.card ?? null) }
  return { gateway, cards, messenger: new NostrRelationMessenger(gateway as never, cards, () => myCard, (pk, hints) => findInboxRelays(gateway as never, pk, { hints }), () => NOW) }
}

describe('NostrRelationMessenger', () => {
  it('sends a friend request as an empty 14470 to the recipient’s 10050 relays', async () => {
    const { gateway, messenger } = setup()

    await messenger.sendRequest(PEER)

    expect(gateway.queryEvents).toHaveBeenCalledWith([{ kinds: [NOSTR_KINDS.DM_RELAY_LIST], authors: [PEER], limit: 1 }])
    expect(gateway.sendGiftWrap).toHaveBeenCalledExactlyOnceWith({
      recipientPubkey: PEER, content: '', relays: ['wss://dm.example'], kind: NOSTR_KINDS.FRIEND_REQUEST,
    })
  })

  it('asks the relays an address named for their list first, when a friend request is the first message', async () => {
    const { gateway, messenger } = setup()
    gateway.queryEventsFrom.mockResolvedValueOnce(dmList('wss://their-inbox.example'))

    await messenger.sendRequest(PEER, ['wss://hint.example'])

    expect(gateway.queryEventsFrom).toHaveBeenCalledWith(['wss://hint.example'], expect.anything(), expect.anything())
    expect(gateway.sendGiftWrap).toHaveBeenCalledWith(expect.objectContaining({ relays: ['wss://their-inbox.example'] }))
  })

  it('sends a payment request as 14474 holding the creq as it is', async () => {
    const { gateway, messenger } = setup()

    await messenger.sendPaymentRequest(PEER, 'creqAbc')

    expect(gateway.sendGiftWrap).toHaveBeenCalledExactlyOnceWith({
      recipientPubkey: PEER, content: 'creqAbc', relays: ['wss://dm.example'], kind: NOSTR_KINDS.PAYMENT_REQUEST,
    })
  })

  it.each(['sendCard', 'sendAccept'] as const)('%s sends my card as 14471 that a friend can read back', async (method) => {
    const { gateway, messenger } = setup()

    await messenger[method](PEER)

    const sent = gateway.sendGiftWrap.mock.calls[0][0]
    expect(sent.kind).toBe(NOSTR_KINDS.CONTACT_CARD)
    expect(parseContactCard(sent.content, NOW)).toEqual({ ok: true, value: myCard })
  })

  it('asks for a card with 14473 that carries my card, so they know where to answer', async () => {
    const { gateway, messenger } = setup()

    await messenger.requestCard(PEER)

    const sent = gateway.sendGiftWrap.mock.calls[0][0]
    expect(sent.kind).toBe(NOSTR_KINDS.CARD_REQUEST)
    expect(parseContactCard(sent.content, NOW)).toEqual({ ok: true, value: myCard })
  })

  it('uses the relays in the card a friend gave me before looking them up', async () => {
    const { gateway, messenger } = setup({ card: held(['wss://their-card.example']) })

    await messenger.sendCard(PEER)

    expect(gateway.queryEvents).not.toHaveBeenCalled()
    expect(gateway.sendGiftWrap.mock.calls[0][0].relays).toEqual(['wss://their-card.example'])
  })

  it('looks the relays up when the held card lists none', async () => {
    const { gateway, messenger } = setup({ card: held([]) })

    await messenger.sendCard(PEER)

    expect(gateway.sendGiftWrap.mock.calls[0][0].relays).toEqual(['wss://dm.example'])
  })

  it.each([['no 10050 list', []], ['a list with no relay tags', [{ created_at: 1, tags: [['x', 'y']] }]], ['only ws:// relays listed', dmList('ws://plain.example')]])(
    'throws and sends nothing when there is %s',
    async (_name, lists) => {
      const { gateway, messenger } = setup({ lists })

      await expect(messenger.sendRequest(PEER)).rejects.toBeInstanceOf(NoRelaysError)

      expect(gateway.sendGiftWrap).not.toHaveBeenCalled()
    },
  )

  it('passes a relay failure up so the relation service reports it as not delivered', async () => {
    const { gateway, messenger } = setup()
    gateway.sendGiftWrap.mockRejectedValue(new Error('all relays refused'))

    await expect(messenger.sendCard(PEER)).rejects.toThrow('all relays refused')
  })

  it('tries the published list when the relays in their card all fail', async () => {
    const { gateway, messenger } = setup({ card: held(['wss://dead.example']) })
    gateway.sendGiftWrap.mockRejectedValueOnce(new Error('unreachable')).mockResolvedValueOnce({})

    await messenger.sendCard(PEER)

    expect(gateway.sendGiftWrap.mock.calls.map((c) => c[0].relays)).toEqual([['wss://dead.example'], ['wss://dm.example']])
  })

  it('keeps the send failure, not "no relays", when their card named relays and no list was found', async () => {
    const { gateway, messenger } = setup({ card: held(['wss://dead.example']), lists: [] })
    gateway.sendGiftWrap.mockRejectedValue(new Error('unreachable'))

    await expect(messenger.sendCard(PEER)).rejects.toThrow('unreachable')
  })

  it('fails when both the card’s relays and the published list fail', async () => {
    const { gateway, messenger } = setup({ card: held(['wss://dead.example']) })
    gateway.sendGiftWrap.mockRejectedValue(new Error('unreachable'))

    await expect(messenger.sendCard(PEER)).rejects.toThrow('unreachable')
  })

  it('uses the newest published list, only its wss relays, and no more than a card holds', async () => {
    const many = Array.from({ length: 15 }, (_, i) => `wss://r${i}.example`)
    const { gateway, messenger } = setup({
      lists: [
        { created_at: 5, tags: [['relay', 'wss://old.example']] },
        { created_at: 9, tags: [['relay', 'ws://plain.example'], ...many.map((u) => ['relay', u])] },
      ],
    })

    await messenger.sendCard(PEER)

    expect(gateway.sendGiftWrap.mock.calls[0][0].relays).toEqual(many.slice(0, CARD_LIMITS.relays))
  })

  describe('a friend’s receive key', () => {
    const INBOX = 'c'.repeat(64)
    const withInbox = (over: Partial<ContactCard> = {}): StoredFriendCard => ({
      pubkey: PEER, receivedAt: 1, card: { ...myCard, relays: ['wss://their-card.example'], inboxPub: INBOX, ...over },
    })

    it('writes a friend request to their npub even when a card of theirs names a key', async () => {
      const { gateway, messenger } = setup({ card: withInbox() })

      await messenger.sendRequest(PEER)

      expect(gateway.sendGiftWrap.mock.calls[0][0].recipientPubkey).toBe(PEER)
    })

    it.each(['sendAccept', 'sendCard', 'requestCard'] as const)(
      'writes %s to it instead of their npub',
      async (method) => {
        const { gateway, messenger } = setup({ card: withInbox() })

        await messenger[method](PEER)

        expect(gateway.sendGiftWrap.mock.calls[0][0].recipientPubkey).toBe(INBOX)
      },
    )

    it('writes a payment request to it', async () => {
      const { gateway, messenger } = setup({ card: withInbox() })

      await messenger.sendPaymentRequest(PEER, 'creqAbc')

      expect(gateway.sendGiftWrap).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recipientPubkey: INBOX, content: 'creqAbc' }))
    })

    it.each([
      ['an expired card', withInbox({ expiresAt: NOW })],
      ['a card with no receive key', withInbox({ inboxPub: undefined })],
      ['no card', null],
    ])('writes to their npub for %s', async (_name, card) => {
      const { gateway, messenger } = setup({ card })

      await messenger.sendCard(PEER)

      expect(gateway.sendGiftWrap.mock.calls[0][0].recipientPubkey).toBe(PEER)
    })

    it('keeps writing to it when the card’s relays fail and the published list is used', async () => {
      const { gateway, messenger } = setup({ card: withInbox() })
      gateway.sendGiftWrap.mockRejectedValueOnce(new Error('down')).mockResolvedValue({})

      await messenger.sendCard(PEER)

      expect(gateway.sendGiftWrap.mock.calls.map(([p]) => p.recipientPubkey)).toEqual([INBOX, INBOX])
      expect(gateway.sendGiftWrap.mock.calls[1][0].relays).toEqual(['wss://dm.example'])
    })
  })
})
