import { describe, expect, it, vi } from 'vitest'
import type { AddressResolverUseCase } from '@/core/ports/driving/address-resolver.usecase'
import { isNostrDirectAddress } from '@/core/domain/nostr-address'
import { PaymentRoute, selectRoute } from '@/core/domain/routing'
import { NostrDirectPaymentService } from '@/core/services/nostr-direct-payment.service'

function makeResolver(directToken?: { mints: string[]; p2pkPubkey?: string; dmRelays?: string[] }): AddressResolverUseCase {
  return {
    resolve: vi.fn().mockResolvedValue({
      address: 'npub1recipient',
      type: 'npub',
      pubkey: 'recipient-pubkey',
      capabilities: directToken ? { directToken } : {},
    }),
  }
}

describe('nostrDirectPayment', () => {
  it('detects npub and nprofile inputs', () => {
    expect(isNostrDirectAddress('npub1abc')).toBe(true)
    expect(isNostrDirectAddress('nprofile1abc')).toBe(true)
    expect(isNostrDirectAddress('alice@example.com')).toBe(false)
  })

  it('resolves with pubkey-based transport targets when mint selection is ready', async () => {
    const service = new NostrDirectPaymentService(makeResolver({
      mints: ['https://mint-b.test'],
      p2pkPubkey: '02abc',
      dmRelays: ['wss://relay.test'],
    }))

    const result = await service.resolve({
      address: 'npub1recipient',
      ownMintUrls: ['https://mint-a.test', 'https://mint-b.test'],
      selectedMintUrl: 'https://mint-b.test',
    })

    expect(result.status).toBe('ready')
    if (result.status !== 'ready') throw new Error('expected ready')
    expect(result.selectedMintUrl).toBe('https://mint-b.test')
    expect(result.validatedData.parsed.sameMintOnly).toBe(true)
    expect(result.validatedData.parsed.p2pkPubkey).toBe('02abc')
    expect(result.validatedData.parsed.transports).toEqual([
      {type:'nostr', target: 'recipient-pubkey'}
    ])
    expect(result.validatedData.parsed.nostrTarget).toBe('recipient-pubkey')
  })

  it('requires explicit mint selection when selected mint is not shared', async () => {
    const service = new NostrDirectPaymentService(makeResolver({
      mints: ['https://mint-b.test'],
      dmRelays: ['wss://relay.test'],
    }))

    const result = await service.resolve({
      address: 'npub1recipient',
      ownMintUrls: ['https://mint-a.test', 'https://mint-b.test'],
      selectedMintUrl: 'https://mint-a.test',
    })

    expect(result.status).toBe('needs-mint-selection')
    if (result.status !== 'needs-mint-selection') throw new Error('expected needs-mint-selection')
    expect(result.commonMintUrls).toEqual(['https://mint-b.test'])
    expect(result.validatedData.parsed.p2pkPubkey).toBeUndefined()
  })

  describe('when the recipient takes none of my mints, or lists none', () => {
    const own = ['https://mint-a.test', 'https://mint-c.test']

    it.each([
      ['takes only another mint', ['https://mint-b.test']],
      ['lists no mints', []],
    ])('sends from my own mint when the recipient %s', async (_name, mints) => {
      const service = new NostrDirectPaymentService(makeResolver({ mints, dmRelays: ['wss://relay.test'] }))

      const result = await service.resolve({ address: 'npub1recipient', ownMintUrls: own, selectedMintUrl: 'https://mint-a.test' })

      expect(result.status).toBe('ready')
      if (result.status !== 'ready') throw new Error('expected ready')
      expect(result.selectedMintUrl).toBe('https://mint-a.test')
      expect(result.commonMintUrls).toEqual(own)
      expect(result.validatedData.parsed.mints).toEqual([])
      expect(result.validatedData.parsed.sameMintOnly).toBe(true)
    })

    it('asks which of my own mints to send from when none is chosen', async () => {
      const service = new NostrDirectPaymentService(makeResolver({ mints: [], dmRelays: ['wss://relay.test'] }))

      const result = await service.resolve({ address: 'npub1recipient', ownMintUrls: own, selectedMintUrl: null })

      expect(result.status).toBe('needs-mint-selection')
      if (result.status !== 'needs-mint-selection') throw new Error('expected selection')
      expect(result.commonMintUrls).toEqual(own)
    })

    it('does not offer a mint I do not hold', async () => {
      const service = new NostrDirectPaymentService(makeResolver({ mints: [], dmRelays: ['wss://relay.test'] }))

      const result = await service.resolve({ address: 'npub1recipient', ownMintUrls: own, selectedMintUrl: 'https://other.test' })

      expect(result.status).toBe('needs-mint-selection')
    })

    it('has nothing to send from when I hold no mints', async () => {
      const service = new NostrDirectPaymentService(makeResolver({ mints: [], dmRelays: ['wss://relay.test'] }))

      const result = await service.resolve({ address: 'npub1recipient', ownMintUrls: [], selectedMintUrl: null })

      expect(result.status).toBe('no-info')
    })

    it('still needs their inbox relays', async () => {
      const service = new NostrDirectPaymentService(makeResolver({ mints: [] }))

      const result = await service.resolve({ address: 'npub1recipient', ownMintUrls: own })

      expect(result.status).toBe('no-relay')
    })

    it('resolves a known address the same way when its info comes with it', () => {
      const service = new NostrDirectPaymentService(makeResolver())

      const result = service.resolveWithInfo({
        address: 'alice@example.com', pubkey: 'p', directToken: { mints: [], dmRelays: ['wss://r.test'] }, ownMintUrls: own, selectedMintUrl: 'https://mint-c.test',
      })

      expect(result.status).toBe('ready')
    })

    it('is routed as a token from my own mint, never refused', async () => {
      const service = new NostrDirectPaymentService(makeResolver({ mints: [], dmRelays: ['wss://relay.test'] }))
      const result = await service.resolve({ address: 'npub1recipient', ownMintUrls: own, selectedMintUrl: 'https://mint-a.test' })
      if (result.status !== 'ready') throw new Error('expected ready')

      const route = selectRoute({ validatedData: result.validatedData, senderMints: { 'https://mint-a.test': 1000 }, amount: 10, privacyMode: false })

      expect(route).toBe(PaymentRoute.OWN_MINT_TOKEN)
    })
  })

  it('fails when recipient has no kind:10050 relay info', async () => {
    const service = new NostrDirectPaymentService(makeResolver({
      mints: ['https://mint-a.test'],
    }))

    const result = await service.resolve({
      address: 'npub1recipient',
      ownMintUrls: ['https://mint-a.test'],
      selectedMintUrl: 'https://mint-a.test',
    })

    expect(result.status).toBe('no-relay')
  })

  it('can send from a funded mint the recipient does not list, when both wallets also list a mint I hold nothing in', async () => {
    const service = new NostrDirectPaymentService(makeResolver({
      mints: ['https://default.test'],
      dmRelays: ['wss://relay.test'],
    }))

    // Asked of every configured mint, the default one is "shared" and the send is pinned to it, even with nothing in it.
    const pinned = await service.resolve({
      address: 'npub1recipient',
      ownMintUrls: ['https://default.test', 'https://funded.test'],
      selectedMintUrl: 'https://default.test',
    })
    if (pinned.status !== 'ready') throw new Error('expected ready')
    expect(
      selectRoute({ validatedData: pinned.validatedData, senderMints: { 'https://funded.test': 1000 }, amount: 100, privacyMode: false }),
    ).toBe(PaymentRoute.CANNOT_SEND)

    // Asked of the mints that hold funds, there is no shared mint and the token goes from my own.
    const own = await service.resolve({
      address: 'npub1recipient',
      ownMintUrls: ['https://funded.test'],
      selectedMintUrl: 'https://funded.test',
    })
    if (own.status !== 'ready') throw new Error('expected ready')
    expect(
      selectRoute({ validatedData: own.validatedData, senderMints: { 'https://funded.test': 1000 }, amount: 100, privacyMode: false }),
    ).toBe(PaymentRoute.OWN_MINT_TOKEN)
  })
})
