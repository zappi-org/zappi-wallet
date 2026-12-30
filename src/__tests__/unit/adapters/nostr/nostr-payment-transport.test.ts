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

describe('NostrPaymentTransport', () => {
  it('uses kind:10050 DM relays', async () => {
    decodeToken.mockClear()
    const gateway = makeGateway([
      { kind: 10050, tags: [['relay', 'wss://dm1.test'], ['relay', 'wss://dm2.test']] },
    ])
    const transport = new NostrPaymentTransport(gateway, decodeToken)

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
    const transport = new NostrPaymentTransport(gateway, decodeToken)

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
    const transport = new NostrPaymentTransport(gateway, decodeToken)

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
    const transport = new NostrPaymentTransport(gateway, decodeToken)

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
      const result = await new NostrPaymentTransport(gateway, decodeToken, friendCards as never, () => NOW)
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
