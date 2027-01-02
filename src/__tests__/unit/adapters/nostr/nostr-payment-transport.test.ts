import { findInboxRelays } from '@/core/services/inbox-relay-finder'
import { describe, expect, it, vi } from 'vitest'
import { NostrPaymentTransport } from '@/adapters/nostr/nostr-payment-transport'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import { nip19 } from 'nostr-tools'

const RECIPIENT_HEX = 'a'.repeat(64)
const decodeToken = vi.fn().mockResolvedValue({
  mint: 'https://mint.test',
  unit: 'sat',
  proofs: [],
})

function makeGateway(
  events: Array<{ kind: number; tags: string[][] }> = [],
  localRelays: { url: string; connected: boolean }[] = [],
): NostrGateway {
  return {
    queryEvents: vi.fn().mockResolvedValue(events.map((event, index) => ({
      id: `event-${index}`,
      pubkey: RECIPIENT_HEX,
      created_at: 1,
      kind: event.kind,
      tags: event.tags,
      content: '',
      sig: 'sig',
    }))),
    queryEventsFrom: vi.fn().mockResolvedValue([]),
    sendGiftWrap: vi.fn().mockResolvedValue({
      id: 'gift-wrap',
      pubkey: RECIPIENT_HEX,
      created_at: 1,
      kind: 1059,
      tags: [],
      content: '',
      sig: 'sig',
    }),
    getRelayStatus: vi.fn().mockReturnValue(localRelays),
  } as unknown as NostrGateway
}

/** The transport as composition builds it: the published inbox list is looked up through the finder on this gateway. */
function newTransport(
  gateway: NostrGateway,
  ...rest: [ConstructorParameters<typeof NostrPaymentTransport>[1], ...unknown[]]
) {
  const [decode, cards, now, waker] = rest as [never, never, never, never]
  return new NostrPaymentTransport(gateway, decode, cards, now, waker, (pk) => findInboxRelays(gateway, pk))
}

describe('NostrPaymentTransport', () => {
  it('uses kind:10050 DM relays', async () => {
    decodeToken.mockClear()
    const gateway = makeGateway([
      { kind: 10050, tags: [['relay', 'wss://dm1.test'], ['relay', 'wss://dm2.test']] },
    ])
    const transport = newTransport(gateway, decodeToken)

    const result = await transport.send({
      recipientPubkey: RECIPIENT_HEX,
      token: 'cashuAinvalid-test-token',
    })

    expect(result.success).toBe(true)
    expect(gateway.queryEvents).toHaveBeenCalledWith([
      { kinds: [10050], authors: [RECIPIENT_HEX], limit: 1 },
    ])
    expect(gateway.sendGiftWrap).toHaveBeenCalledWith(expect.objectContaining({
      recipientPubkey: RECIPIENT_HEX,
      relays: ['wss://dm1.test', 'wss://dm2.test'],
    }))
    expect(decodeToken).toHaveBeenCalledWith('cashuAinvalid-test-token')
  })

  it('returns No relays available when kind:10050 is missing (no local fallback)', async () => {
    decodeToken.mockClear()
    const gateway = makeGateway([])
    const transport = newTransport(gateway, decodeToken)

    const result = await transport.send({
      recipientPubkey: RECIPIENT_HEX,
      token: 'cashuAinvalid-test-token',
    })

    expect(result).toEqual({ success: false, error: 'No relays available' })
    expect(gateway.sendGiftWrap).not.toHaveBeenCalled()
    expect(decodeToken).not.toHaveBeenCalled()
  })

  it('prioritizes nprofile relay hints over kind:10050', async () => {
    decodeToken.mockClear()
    const gateway = makeGateway([
      { kind: 10050, tags: [['relay', 'wss://k10050.test']] },
    ])
    const transport = newTransport(gateway, decodeToken)

    const nprofile = nip19.nprofileEncode({
      pubkey: RECIPIENT_HEX,
      relays: ['wss://nprofile-hint.test'],
    })

    const result = await transport.send({
      recipientPubkey: nprofile,
      token: 'cashuAinvalid-test-token',
    })

    expect(result.success).toBe(true)
    expect(gateway.sendGiftWrap).toHaveBeenCalledWith(expect.objectContaining({
      recipientPubkey: RECIPIENT_HEX,
      relays: ['wss://nprofile-hint.test'],
    }))
    expect(gateway.queryEvents).not.toHaveBeenCalled()
  })

  it('falls through to kind:10050 for npub input', async () => {
    decodeToken.mockClear()
    const gateway = makeGateway([
      { kind: 10050, tags: [['relay', 'wss://dm.test']] },
    ])
    const transport = newTransport(gateway, decodeToken)

    const npub = nip19.npubEncode(RECIPIENT_HEX)
    const result = await transport.send({
      recipientPubkey: npub,
      token: 'cashuAtest-token',
    })

    expect(result.success).toBe(true)
    expect(gateway.queryEvents).toHaveBeenCalledWith([
      { kinds: [10050], authors: [RECIPIENT_HEX], limit: 1 },
    ])
    expect(gateway.sendGiftWrap).toHaveBeenCalledWith(expect.objectContaining({
      recipientPubkey: RECIPIENT_HEX,
      relays: ['wss://dm.test'],
    }))
  })

  describe('a friend’s card', () => {
    const NOW = 1_700_000_000_000
    const card = (over: Record<string, unknown> = {}) => ({
      pubkey: RECIPIENT_HEX, receivedAt: 1,
      card: { version: 1, seq: 1, expiresAt: NOW + 1000, mints: [], relays: ['wss://card.test'], ...over },
    })
    const sendWith = async (stored: unknown, events: Array<{ kind: number; tags: string[][] }> = [{ kind: 10050, tags: [['relay', 'wss://dm1.test']] }]) => {
      const gateway = makeGateway(events)
      const friendCards = { get: vi.fn().mockResolvedValue(stored) }
      const result = await newTransport(gateway, decodeToken, friendCards as never, () => NOW)
        .send({ recipientPubkey: RECIPIENT_HEX, token: 'cashuAinvalid-test-token' })
      return { gateway, result }
    }

    it('sends to the relays in the card, without looking up their 10050', async () => {
      const { gateway, result } = await sendWith(card())

      expect(result.success).toBe(true)
      expect(gateway.queryEvents).not.toHaveBeenCalled()
      expect(gateway.sendGiftWrap).toHaveBeenCalledWith(expect.objectContaining({ relays: ['wss://card.test'] }))
    })

    it('sends even when the friend no longer publishes a 10050', async () => {
      const { result } = await sendWith(card(), [])

      expect(result.success).toBe(true)
    })

    it('writes to the receive key in the card instead of the npub', async () => {
      const INBOX = 'd'.repeat(64)
      const { gateway } = await sendWith(card({ inboxPub: INBOX }))

      expect(gateway.sendGiftWrap).toHaveBeenCalledWith(expect.objectContaining({ recipientPubkey: INBOX, relays: ['wss://card.test'] }))
    })

    it.each([
      ['an expired card', card({ expiresAt: NOW, inboxPub: 'd'.repeat(64) })],
      ['a card with no receive key', card()],
      ['no card', null],
    ])('writes to the npub for %s', async (_name, stored) => {
      const { gateway } = await sendWith(stored)

      expect(gateway.sendGiftWrap).toHaveBeenCalledWith(expect.objectContaining({ recipientPubkey: RECIPIENT_HEX }))
    })

    it.each([
      ['an expired card', card({ expiresAt: NOW })],
      ['a card with no relays', card({ relays: [] })],
      ['no card', null],
    ])('looks the 10050 up for %s', async (_name, stored) => {
      const { gateway } = await sendWith(stored)

      expect(gateway.sendGiftWrap).toHaveBeenCalledWith(expect.objectContaining({ relays: ['wss://dm1.test'] }))
    })
  })
})

describe('NostrPaymentTransport — waking the friend', () => {
  const decodeWithProofs = vi.fn().mockResolvedValue({
    mint: 'https://mint.test',
    unit: 'sat',
    proofs: [{ amount: 8 }, { amount: 2 }],
  })
  const relays = [{ kind: 10050, tags: [['relay', 'wss://dm1.test']] }]

  it('wakes the friend with what was sent, after the token is out', async () => {
    const order: string[] = []
    const gateway = makeGateway(relays)
    ;(gateway.sendGiftWrap as ReturnType<typeof vi.fn>).mockImplementation(async () => void order.push('sent'))
    const waker = { wake: vi.fn(async () => void order.push('woke')) }
    const transport = newTransport(gateway, decodeWithProofs, undefined, Date.now, waker)

    const result = await transport.send({ recipientPubkey: RECIPIENT_HEX, token: 'cashuA-test' })

    expect(result.success).toBe(true)
    expect(waker.wake).toHaveBeenCalledWith({ recipientPubkey: RECIPIENT_HEX, amountSats: 10 })
    expect(order).toEqual(['sent', 'woke'])
  })

  it('wakes the friend by their npub even when paid through an nprofile', async () => {
    const waker = { wake: vi.fn(async () => {}) }
    const nprofile = nip19.nprofileEncode({ pubkey: RECIPIENT_HEX, relays: ['wss://r.test'] })
    const transport = newTransport(makeGateway(), decodeWithProofs, undefined, Date.now, waker)
    await transport.send({ recipientPubkey: nprofile, token: 'cashuA-test' })
    expect(waker.wake).toHaveBeenCalledWith({ recipientPubkey: RECIPIENT_HEX, amountSats: 10 })
  })

  it('does not wake anyone when the send fails', async () => {
    const gateway = makeGateway(relays)
    ;(gateway.sendGiftWrap as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('relay down'))
    const waker = { wake: vi.fn(async () => {}) }
    const transport = newTransport(gateway, decodeWithProofs, undefined, Date.now, waker)
    const result = await transport.send({ recipientPubkey: RECIPIENT_HEX, token: 'cashuA-test' })
    expect(result.success).toBe(false)
    expect(waker.wake).not.toHaveBeenCalled()
  })

  it('does not announce a token that is not in sats as if it were', async () => {
    const waker = { wake: vi.fn(async () => {}) }
    const usd = vi.fn().mockResolvedValue({ mint: 'https://mint.test', unit: 'usd', proofs: [{ amount: 500 }] })
    const transport = newTransport(makeGateway(relays), usd, undefined, Date.now, waker)
    expect((await transport.send({ recipientPubkey: RECIPIENT_HEX, token: 'cashuA-test' })).success).toBe(true)
    expect(waker.wake).not.toHaveBeenCalled()
  })

  it('does not wake anyone when the amount is not known (the raw token went out)', async () => {
    const waker = { wake: vi.fn(async () => {}) }
    const failing = vi.fn().mockRejectedValue(new Error('cannot decode'))
    const transport = newTransport(makeGateway(relays), failing, undefined, Date.now, waker)
    expect((await transport.send({ recipientPubkey: RECIPIENT_HEX, token: 'cashuA-test' })).success).toBe(true)
    expect(waker.wake).not.toHaveBeenCalled()
  })

  it('does not make the sender wait for, or fail on, the wake-up', async () => {
    let release!: () => void
    const waker = { wake: vi.fn(() => new Promise<void>((r) => (release = r))) }
    const transport = newTransport(makeGateway(relays), decodeWithProofs, undefined, Date.now, waker)
    expect((await transport.send({ recipientPubkey: RECIPIENT_HEX, token: 'cashuA-test' })).success).toBe(true)
    release()
  })
})

