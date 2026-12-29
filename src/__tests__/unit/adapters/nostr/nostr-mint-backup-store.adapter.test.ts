import { describe, expect, it, vi } from 'vitest'
import { KeyManagerAdapter } from '@/adapters/crypto/key-manager.adapter'
import { NostrExternalMnemonicMintDiscoveryAdapter } from '@/adapters/nostr/external-mnemonic-mint-discovery.adapter'
import { deriveMintBackupKeyPair } from '@/adapters/nostr/internal/mint-backup-key'
import { deriveSeedKeyPair } from '@/adapters/nostr/internal/seed-key'
import { decrypt, getConversationKey, signEvent, verifyEventSignature } from '@/adapters/nostr/internal/nostr-crypto'
import { NostrMintBackupStore } from '@/adapters/nostr/nostr-mint-backup-store.adapter'
import type { NostrEvent } from '@/core/domain/nostr'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const NOW = 1_700_000_000_000
const seed = new KeyManagerAdapter().deriveBip39Seed(MNEMONIC)

function setup(over: { seed?: Uint8Array | null; fail?: boolean; existing?: NostrEvent[]; queryFails?: boolean } = {}) {
  const published: NostrEvent[] = []
  const gateway = {
    publishSigned: vi.fn(async (event: NostrEvent) => {
      if (over.fail) throw new Error('no relay accepted it')
      published.push(event)
      return event
    }),
  }
  const queryEvents = vi.fn(async () => {
    if (over.queryFails) throw new Error('relays unreachable')
    return over.existing ?? []
  })
  const store = new NostrMintBackupStore({ ...gateway, queryEvents }, { getSeed: () => (over.seed === undefined ? seed : over.seed), now: () => NOW })
  return { store, gateway, published, queryEvents }
}

function olderCopy(createdAt: number, over: Partial<NostrEvent> = {}): NostrEvent {
  const keys = deriveMintBackupKeyPair(seed)
  return signEvent(
    { pubkey: keys.publicKeyHex, created_at: createdAt, kind: 30078, tags: [['d', 'mint-list']], content: 'x', ...over },
    keys.privateKeyHex,
  )
}

const open = (event: NostrEvent) => {
  const keys = deriveMintBackupKeyPair(seed)
  return JSON.parse(decrypt(event.content, getConversationKey(keys.privateKeyHex, keys.publicKeyHex)))
}

describe('NostrMintBackupStore', () => {
  it('saves the list as an addressable event of the Cashu.me kind, signed by the seed’s mint backup key', async () => {
    const { store, published } = setup()

    expect(await store.save(['https://a.example', 'https://b.example'])).toEqual({ ok: true, value: undefined })

    expect(published).toHaveLength(1)
    const [event] = published
    expect(event).toMatchObject({ kind: 30078, tags: [['d', 'mint-list']], created_at: NOW / 1000, pubkey: deriveMintBackupKeyPair(seed).publicKeyHex })
    expect(verifyEventSignature(event)).toBe(true)
  })

  it('encrypts the list so the relay sees no mint address', async () => {
    const { store, published } = setup()

    await store.save(['https://secret-mint.example'])

    expect(published[0].content).not.toContain('secret-mint')
    expect(open(published[0])).toEqual({ mints: ['https://secret-mint.example'], timestamp: NOW / 1000 })
  })

  it('keeps the order of the list', async () => {
    const { store, published } = setup()

    await store.save(['https://b.example', 'https://a.example', 'https://c.example'])

    expect(open(published[0]).mints).toEqual(['https://b.example', 'https://a.example', 'https://c.example'])
  })

  it('writes https for a mint given without a scheme, drops trailing slashes and repeats, and leaves out what is not http(s)', async () => {
    const { store, published } = setup()

    await store.save(['a.example/', 'https://a.example', 'HTTPS://A.EXAMPLE/', 'http://b.example', 'ftp://c.example', 'javascript:alert(1)', '', '   ', 'https://x y.example'])

    expect(open(published[0]).mints).toEqual(['https://a.example', 'http://b.example'])
  })

  it('does not save a list with nothing in it, which would replace a good copy', async () => {
    const { store, gateway } = setup()

    expect(await store.save([])).toEqual({ ok: false, error: 'empty' })
    expect(await store.save(['ftp://nope.example', ''])).toEqual({ ok: false, error: 'empty' })
    expect(gateway.publishSigned).not.toHaveBeenCalled()
  })

  it('does not save while the wallet is locked', async () => {
    const { store, gateway } = setup({ seed: null })

    expect(await store.save(['https://a.example'])).toEqual({ ok: false, error: 'locked' })
    expect(gateway.publishSigned).not.toHaveBeenCalled()
  })

  it('reports unavailable when no relay takes it', async () => {
    const { store } = setup({ fail: true })

    expect(await store.save(['https://a.example'])).toEqual({ ok: false, error: 'unavailable' })
  })

  it('is read back, in the same order, by the restore that looks for a mint list from a seed', async () => {
    const { store, published } = setup()
    await store.save(['https://b.example', 'https://a.example'])
    const gateway = {
      connect: vi.fn().mockResolvedValue(undefined),
      // First the public profile (nothing there), then the encrypted backup.
      queryEvents: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(published),
    } as unknown as NostrGateway
    const discovery = new NostrExternalMnemonicMintDiscoveryAdapter(gateway, new KeyManagerAdapter(), { getDiscoveryRelays: () => [] })

    const found = await discovery.discoverMintUrls({ mnemonic: MNEMONIC })

    expect(found.mintUrls).toEqual(['https://b.example', 'https://a.example'])
    expect(found.discoveredMints.map((m) => m.source)).toEqual(['encrypted-backup', 'encrypted-backup'])
  })

  it('writes under a key that is neither the wallet’s own Nostr key nor the account backup key', async () => {
    const keyManager = new KeyManagerAdapter()
    const { published, store } = setup()
    await store.save(['https://a.example'])

    expect(published[0].pubkey).not.toBe(keyManager.deriveNostrKeyPair(MNEMONIC).publicKey)
    expect(published[0].pubkey).not.toBe(deriveSeedKeyPair(seed, 'zappi-contacts-backup-v1').publicKeyHex)
  })

  describe('being newer than the copy on the relays', () => {
    it('is one second newer than a copy whose time is ahead of this clock, so the relay keeps the new one', async () => {
      const ahead = NOW / 1000 + 600
      const { store, published } = setup({ existing: [olderCopy(ahead)] })

      await store.save(['https://a.example'])

      expect(published[0].created_at).toBe(ahead + 1)
    })

    it('is one second newer than a copy written in the same second', async () => {
      const { store, published } = setup({ existing: [olderCopy(NOW / 1000)] })

      await store.save(['https://a.example'])

      expect(published[0].created_at).toBe(NOW / 1000 + 1)
    })

    it('uses the clock when the copy there is older', async () => {
      const { store, published } = setup({ existing: [olderCopy(NOW / 1000 - 5000)] })

      await store.save(['https://a.example'])

      expect(published[0].created_at).toBe(NOW / 1000)
    })

    it('looks for the copy under this key and this d tag only', async () => {
      const { store, queryEvents } = setup()

      await store.save(['https://a.example'])

      expect(queryEvents).toHaveBeenCalledWith([
        expect.objectContaining({ kinds: [30078], authors: [deriveMintBackupKeyPair(seed).publicKeyHex], '#d': ['mint-list'] }),
      ])
    })

    it('does not take its time from an event of another author, another kind, or with a bad signature', async () => {
      // Through JSON, so the copy does not keep the "already verified" mark nostr-tools puts on what it signs.
      const forged: NostrEvent = { ...JSON.parse(JSON.stringify(olderCopy(NOW / 1000 + 9999))), sig: 'f'.repeat(128) }
      const otherKind = olderCopy(NOW / 1000 + 9999, { kind: 30079 })
      const otherAuthor = signEvent({ pubkey: '', created_at: NOW / 1000 + 9999, kind: 30078, tags: [['d', 'mint-list']], content: 'x' }, '11'.repeat(32))
      const { store, published } = setup({ existing: [forged, otherKind, otherAuthor] })

      await store.save(['https://a.example'])

      expect(published[0].created_at).toBe(NOW / 1000)
    })

    it('still saves, using the clock, when the relays cannot be asked', async () => {
      const { store, published } = setup({ queryFails: true })

      expect(await store.save(['https://a.example'])).toEqual({ ok: true, value: undefined })
      expect(published[0].created_at).toBe(NOW / 1000)
    })
  })
})
