import { describe, it, expect, vi } from 'vitest'
import { NostrBackupStore } from '@/adapters/nostr/nostr-backup-store.adapter'
import { deriveSeedKeyPair } from '@/adapters/nostr/internal/seed-key'
import { encrypt, getConversationKey, signEvent } from '@/adapters/nostr/internal/nostr-crypto'
import { NOSTR_KINDS } from '@/core/constants'
import { BACKUP_FORMAT_VERSION, type BackupSnapshot } from '@/core/domain/backup'
import type { NostrEvent, NostrFilter } from '@/core/domain/nostr'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'

const SEED = new Uint8Array(64).map((_, i) => i + 1)
const OTHER_SEED = new Uint8Array(64).map((_, i) => 200 - i)

const dOf = (e: NostrEvent) => e.tags.find((t) => t[0] === 'd')?.[1]

/** A relay that keeps the newest event for each (author, kind, d), like a replaceable event. */
function fakeGateway(opts: { failPublishAt?: number; failConnect?: boolean; offline?: boolean } = {}) {
  // `opts` is read on every call, so a test can change it between saves.
  const stored = new Map<string, NostrEvent>()
  const published: NostrEvent[] = []
  const gateway = {
    getRelayStatus: vi.fn(() => (opts.offline ? [] : [{ url: 'wss://r', connected: true }])),
    connect: vi.fn(async () => {
      if (opts.failConnect) throw new Error('offline')
    }),
    publishSigned: vi.fn(async (event: NostrEvent) => {
      if (opts.failPublishAt !== undefined && published.length === opts.failPublishAt) throw new Error('rejected')
      published.push(event)
      const key = `${event.pubkey}:${event.kind}:${dOf(event)}`
      const held = stored.get(key)
      if (!held || event.created_at >= held.created_at) stored.set(key, event)
      return event
    }),
    queryEvents: vi.fn(async (filters: NostrFilter[]) =>
      [...stored.values()].filter((e) =>
        filters.some(
          (f) =>
            (!f.kinds || f.kinds.includes(e.kind)) &&
            (!f.authors || f.authors.includes(e.pubkey)) &&
            (!f['#d'] || f['#d'].includes(dOf(e) ?? '')),
        ),
      ),
    ),
  }
  return { gateway: gateway as unknown as NostrGateway, stored, published, raw: gateway }
}

const snapshot = (n = 2, generation = 'gen-1'): BackupSnapshot => ({
  format: BACKUP_FORMAT_VERSION,
  generation,
  createdAt: Math.floor(Date.now() / 1000),
  contacts: Array.from({ length: n }, (_, i) => ({
    id: `c${i}`, version: 1, changeId: 'x', name: `name ${i} ${Math.random()}`,
    addresses: [], createdAt: 1, updatedAt: 1,
  })),
  relations: [],
})

/** The phrase "old wallet phrase" belongs to the wallet whose seed is SEED. */
const PHRASE = 'old wallet phrase'
const keyManager = {
  validateMnemonic: vi.fn((m: string) => m === PHRASE),
  deriveBip39Seed: vi.fn((_m: string) => SEED),
}

const make = (g: ReturnType<typeof fakeGateway>, extra: Record<string, unknown> = {}) =>
  new NostrBackupStore(g.gateway, keyManager, { getSeed: () => SEED, ...extra })

describe('NostrBackupStore', () => {
  it('reads back what it saved, through the relay as encrypted text', async () => {
    const g = fakeGateway()
    const snap = snapshot()

    expect((await make(g).save(snap)).ok).toBe(true)
    const loaded = await make(g).load()

    expect(loaded).toEqual({ ok: true, value: snap })
    const [event] = g.published
    expect(event.kind).toBe(NOSTR_KINDS.ACCOUNT_BACKUP)
    expect(event.content).not.toContain('name 0')
    expect(dOf(event)).toBe('contacts')
  })

  it('signs with a key derived from the seed, not the main key, and not the mint backup key', async () => {
    const g = fakeGateway()
    await make(g).save(snapshot())

    const derived = deriveSeedKeyPair(SEED, 'zappi-contacts-backup-v1').publicKeyHex
    expect(g.published[0].pubkey).toBe(derived)
    expect(derived).not.toBe(deriveSeedKeyPair(SEED, 'cashu-mint-backup').publicKeyHex)
  })

  it('finds nothing under a different seed', async () => {
    const g = fakeGateway()
    await make(g).save(snapshot())

    const other = new NostrBackupStore(g.gateway, keyManager, { getSeed: () => OTHER_SEED })
    expect(await other.load()).toEqual({ ok: true, value: null })
  })

  it('refuses both ways while locked', async () => {
    const g = fakeGateway()
    const locked = new NostrBackupStore(g.gateway, keyManager, { getSeed: () => null })

    expect(await locked.save(snapshot())).toEqual({ ok: false, error: 'locked' })
    expect(await locked.load()).toEqual({ ok: false, error: 'locked' })
    expect(g.raw.publishSigned).not.toHaveBeenCalled()
  })

  describe('reading the backup of another wallet by its recovery phrase', () => {
    const fromPhrase = { mnemonic: PHRASE }

    it('finds what that wallet saved, even though this wallet has a different seed', async () => {
      const g = fakeGateway()
      const snap = snapshot()
      await make(g).save(snap)

      const newWallet = new NostrBackupStore(g.gateway, keyManager, { getSeed: () => OTHER_SEED })

      expect(await newWallet.load()).toEqual({ ok: true, value: null })
      expect(await newWallet.load(fromPhrase)).toEqual({ ok: true, value: snap })
    })

    it('takes the phrase as typed: extra spaces and capitals', async () => {
      const g = fakeGateway()
      const snap = snapshot()
      await make(g).save(snap)

      keyManager.deriveBip39Seed.mockClear()
      expect(await make(g).load({ mnemonic: '  Old  WALLET phrase ' })).toEqual({ ok: true, value: snap })
      // The seed must come from the cleaned phrase: the typed one is a different wallet to the key derivation.
      expect(keyManager.deriveBip39Seed).toHaveBeenCalledWith(PHRASE)
    })

    it('refuses a phrase that is not valid, without asking any relay', async () => {
      const g = fakeGateway()

      expect(await make(g).load({ mnemonic: 'not a phrase' })).toEqual({ ok: false, error: 'invalid' })
      expect(g.raw.queryEvents).not.toHaveBeenCalled()
      expect(g.raw.connect).not.toHaveBeenCalled()
    })

    it('connects to the restore relays first, and reports a failed connection instead of "no backup"', async () => {
      const g = fakeGateway()
      await make(g, { getRelays: () => ['wss://r'] }).load(fromPhrase)
      expect(g.raw.connect).toHaveBeenCalledWith(['wss://r'])

      const down = fakeGateway({ failConnect: true })
      expect(await make(down, { getRelays: () => ['wss://r'] }).load(fromPhrase)).toEqual({ ok: false, error: 'unavailable' })
    })

    it('reading this wallet\'s own backup never reconnects, so the user\'s relays stay', async () => {
      const g = fakeGateway()
      await make(g, { getRelays: () => ['wss://r'] }).load()

      expect(g.raw.connect).not.toHaveBeenCalled()
    })
  })

  it('reports unavailable when a relay write fails', async () => {
    const g = fakeGateway({ failPublishAt: 0 })

    expect(await make(g).save(snapshot())).toEqual({ ok: false, error: 'unavailable' })
  })

  describe('in several pages', () => {
    const paged = { pageChars: 200 }

    it('splits a big backup, publishes the head last, and reads it all back', async () => {
      const g = fakeGateway()
      const snap = snapshot(40)

      await make(g, paged).save(snap)

      expect(g.published.length).toBeGreaterThan(2)
      expect(dOf(g.published[g.published.length - 1])).toBe('contacts')
      expect(g.published.slice(0, -1).every((e) => dOf(e)?.startsWith('contacts:0:'))).toBe(true)
      expect(await make(g, paged).load()).toEqual({ ok: true, value: snap })
    })

    it('says incomplete when a page is missing', async () => {
      const g = fakeGateway()
      await make(g, paged).save(snapshot(40))
      const gone = [...g.stored.keys()].find((k) => k.includes(':contacts:0:1'))!
      g.stored.delete(gone)

      expect(await make(g, paged).load()).toEqual({ ok: false, error: 'incomplete' })
    })

    it('ignores a page that belongs to another save', async () => {
      const g = fakeGateway()
      await make(g, paged).save(snapshot(40, 'gen-a'))
      const key = [...g.stored.keys()].find((k) => k.includes(':contacts:0:1'))!
      // The same page slot, rewritten by a save of another generation that never finished.
      const keys = deriveSeedKeyPair(SEED, 'zappi-contacts-backup-v1')
      const ck = getConversationKey(keys.privateKeyHex, keys.publicKeyHex)
      const stranger = signEvent(
        {
          pubkey: keys.publicKeyHex, created_at: Math.floor(Date.now() / 1000) + 5,
          kind: NOSTR_KINDS.ACCOUNT_BACKUP, tags: [['d', 'contacts:0:1']],
          content: encrypt(JSON.stringify({ g: 'gen-b', s: 0, n: g.stored.size, i: 1, d: 'AAAA' }), ck),
        },
        keys.privateKeyHex,
      )
      g.stored.set(key, stranger)

      expect(await make(g, paged).load()).toEqual({ ok: false, error: 'incomplete' })
    })
  })

  it('takes the newest head that reads, and falls back past one that does not', async () => {
    const g = fakeGateway()
    const old = snapshot(1, 'old')
    await make(g).save(old)
    const keys = deriveSeedKeyPair(SEED, 'zappi-contacts-backup-v1')
    const ck = getConversationKey(keys.privateKeyHex, keys.publicKeyHex)
    const bad = (at: number) =>
      signEvent(
        { pubkey: keys.publicKeyHex, created_at: at, kind: NOSTR_KINDS.ACCOUNT_BACKUP, tags: [['d', 'contacts']], content: encrypt('not json', ck) },
        keys.privateKeyHex,
      )
    // The fake keeps one head per d; hand the store two heads as two relays would.
    const good = [...g.stored.values()][0]
    g.raw.queryEvents.mockResolvedValueOnce([bad(good.created_at + 10), good])

    expect(await make(g).load()).toEqual({ ok: true, value: old })
  })

  it('refuses a head that is not a backup, and a backup from a newer app', async () => {
    const g = fakeGateway()
    const keys = deriveSeedKeyPair(SEED, 'zappi-contacts-backup-v1')
    const ck = getConversationKey(keys.privateKeyHex, keys.publicKeyHex)
    const head = (content: string) =>
      signEvent(
        { pubkey: keys.publicKeyHex, created_at: 1, kind: NOSTR_KINDS.ACCOUNT_BACKUP, tags: [['d', 'contacts']], content },
        keys.privateKeyHex,
      )

    g.raw.queryEvents.mockResolvedValueOnce([head('garbage')])
    expect(await make(g).load()).toEqual({ ok: false, error: 'corrupt' })

    g.raw.queryEvents.mockResolvedValueOnce([head(encrypt(JSON.stringify({ g: 'g', s: 0, n: 1, i: 0, d: '!!!' }), ck))])
    expect(await make(g).load()).toEqual({ ok: false, error: 'corrupt' })

    const newer = { ...snapshot(), format: BACKUP_FORMAT_VERSION + 1 }
    const spy = fakeGateway()
    await make(spy).save(newer as unknown as BackupSnapshot)
    expect(await make(spy).load()).toEqual({ ok: false, error: 'unsupported-version' })
  })

  it('does not unpack a backup that grows past the cap', async () => {
    const g = fakeGateway()
    const bomb = { ...snapshot(1), contacts: [{ id: 'c', version: 1, changeId: 'x', name: 'n', addresses: [], createdAt: 1, updatedAt: 1, pad: 'a'.repeat(20 * 1024 * 1024) }] }
    await make(g).save(bomb as unknown as BackupSnapshot)

    expect(await make(g).load()).toEqual({ ok: false, error: 'corrupt' })
  })

  it('says unavailable, not "no backup", when no relay is connected even though connect() did not throw', async () => {
    const g = fakeGateway({ offline: true })

    expect(await make(g, { getRelays: () => ['wss://r'] }).load()).toEqual({ ok: false, error: 'unavailable' })
    expect(await make(g).load()).toEqual({ ok: false, error: 'unavailable' })
  })

  describe('a save that stops half way', () => {
    it('leaves the backup that was there readable', async () => {
      const paged = { pageChars: 200 }
      const opts: { failPublishAt?: number } = {}
      const g = fakeGateway(opts)
      const first = snapshot(40, 'gen-a')
      const second = snapshot(40, 'gen-b')
      const probe = fakeGateway()
      await make(probe, paged).save(second)
      const pagesOfSecond = probe.published.length
      await make(g, paged).save(first)

      // The head is the last write of the second save: make that one fail.
      opts.failPublishAt = g.published.length + pagesOfSecond - 1

      expect((await make(g, paged).save(second)).ok).toBe(false)
      expect(await make(g, paged).load()).toEqual({ ok: true, value: first })
    })

    it('uses the other slot each time, so the next save reads back too', async () => {
      const g = fakeGateway()
      const a = snapshot(40, 'gen-a')
      const b = snapshot(40, 'gen-b')
      await make(g, { pageChars: 200 }).save(a)
      await make(g, { pageChars: 200 }).save(b)

      expect(await make(g, { pageChars: 200 }).load()).toEqual({ ok: true, value: b })
      expect(g.published.some((e) => dOf(e)?.startsWith('contacts:0:'))).toBe(true)
      expect(g.published.some((e) => dOf(e)?.startsWith('contacts:1:'))).toBe(true)
    })
  })

  it('two saves in the same second: the later one is the one read back', async () => {
    const g = fakeGateway()
    const a = snapshot(1, 'gen-a')
    const b = snapshot(1, 'gen-b')
    await make(g).save(a)
    await make(g).save(b)

    expect(await make(g).load()).toEqual({ ok: true, value: b })
    expect(g.published[1].created_at).toBeGreaterThan(g.published[0].created_at)
  })

  it('ignores events that are forged, signed by someone else, or of another kind', async () => {
    const g = fakeGateway()
    const snap = snapshot()
    await make(g).save(snap)
    const real = [...g.stored.values()][0]
    // Another backup that opens with our key, so only the checks on who wrote it can reject it.
    const lookalike = fakeGateway()
    await make(lookalike).save(snapshot(3, 'gen-other'))
    const other = [...lookalike.stored.values()][0]
    const stranger = deriveSeedKeyPair(OTHER_SEED, 'zappi-contacts-backup-v1')
    const foreign = signEvent(
      { pubkey: stranger.publicKeyHex, created_at: real.created_at + 50, kind: NOSTR_KINDS.ACCOUNT_BACKUP, tags: [['d', 'contacts']], content: other.content },
      stranger.privateKeyHex,
    )
    // A JSON round trip drops nostr-tools' hidden "already verified" mark, as an event off the wire has none.
    const wire = (e: NostrEvent): NostrEvent => JSON.parse(JSON.stringify(e))
    const forged = { ...wire(other), created_at: real.created_at + 60, sig: 'f'.repeat(128) }
    const mine = deriveSeedKeyPair(SEED, 'zappi-contacts-backup-v1')
    const otherKind = signEvent(
      { pubkey: mine.publicKeyHex, created_at: real.created_at + 70, kind: 1, tags: [['d', 'contacts']], content: other.content },
      mine.privateKeyHex,
    )
    g.raw.queryEvents.mockResolvedValueOnce([foreign, forged, otherKind, real])

    expect(await make(g).load()).toEqual({ ok: true, value: snap })
  })

  it('skips an event of the wrong shape instead of giving up on the good ones next to it', async () => {
    const g = fakeGateway()
    const snap = snapshot()
    await make(g).save(snap)
    const real = [...g.stored.values()][0]
    const malformed = { ...JSON.parse(JSON.stringify(real)), content: null, created_at: real.created_at + 5 }
    g.raw.queryEvents.mockResolvedValueOnce([malformed, real])

    expect(await make(g).load()).toEqual({ ok: true, value: snap })
  })

  it('reports why the newest copy failed, not an older one', async () => {
    const g = fakeGateway()
    const keys = deriveSeedKeyPair(SEED, 'zappi-contacts-backup-v1')
    const ck = getConversationKey(keys.privateKeyHex, keys.publicKeyHex)
    const head = (at: number, content: string) =>
      signEvent(
        { pubkey: keys.publicKeyHex, created_at: at, kind: NOSTR_KINDS.ACCOUNT_BACKUP, tags: [['d', 'contacts']], content },
        keys.privateKeyHex,
      )
    const newer = fakeGateway()
    await make(newer).save({ ...snapshot(), format: BACKUP_FORMAT_VERSION + 1 } as unknown as BackupSnapshot)
    const newest = head(99, [...newer.stored.values()][0].content)
    g.raw.queryEvents.mockResolvedValueOnce([head(1, encrypt('not json', ck)), newest])

    expect(await make(g).load()).toEqual({ ok: false, error: 'unsupported-version' })
  })

  it('refuses pages whose numbers do not add up', async () => {
    const keys = deriveSeedKeyPair(SEED, 'zappi-contacts-backup-v1')
    const ck = getConversationKey(keys.privateKeyHex, keys.publicKeyHex)
    const headWith = (page: unknown) =>
      signEvent(
        { pubkey: keys.publicKeyHex, created_at: 1, kind: NOSTR_KINDS.ACCOUNT_BACKUP, tags: [['d', 'contacts']], content: encrypt(JSON.stringify(page), ck) },
        keys.privateKeyHex,
      )

    for (const page of [
      { g: 'g', s: 0, n: 201, i: 0, d: 'AA' },   // more pages than the cap
      { g: 'g', s: 0, n: 2, i: 2, d: 'AA' },     // page number past the end
      { g: 'g', s: 0, n: 2, i: 1, d: 'AA' },     // a head that is not page 0
      { g: 'g', s: 2, n: 1, i: 0, d: 'AA' },     // a slot that does not exist
    ]) {
      const g = fakeGateway()
      g.raw.queryEvents.mockResolvedValueOnce([headWith(page)])
      expect(await make(g).load()).toEqual({ ok: false, error: 'corrupt' })
    }
  })

  it('at the default page size a full page still fits inside what NIP-44 can encrypt', async () => {
    const g = fakeGateway()
    // Names that do not compress, so the backup needs more than one default-sized page.
    const noise = () => Array.from({ length: 8 }, () => Math.random().toString(36).slice(2)).join('')
    const big = { ...snapshot(0), contacts: Array.from({ length: 1500 }, (_, i) => ({ id: `c${i}`, version: 1, changeId: 'x', name: noise(), addresses: [], createdAt: 1, updatedAt: 1 })) }

    expect((await make(g).save(big)).ok).toBe(true)
    expect(g.published.length).toBeGreaterThan(1)
    expect(await make(g).load()).toEqual({ ok: true, value: big })
  })
})
