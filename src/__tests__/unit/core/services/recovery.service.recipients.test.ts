/**
 * RecoveryService — the receive keys friends write to.
 *
 * Each key is read with its own cursor and secret, has its own 30-day deep-resync marker, and a key I
 * stopped telling friends about does not give a blocked sender a way past the filter the live subscription has.
 */
import { describe, it, expect, vi } from 'vitest'
import { RecoveryService } from '@/core/services/recovery.service'
import type { NostrGateway, UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { AnchorStore } from '@/core/ports/driven/anchor.port'
import type { RecoveryStore } from '@/core/ports/driven/recovery-store.port'
import type { FailedIncomingStore } from '@/core/ports/driven/failed-incoming-store.port'
import type { TokenReceiver } from '@/core/ports/driven/token-receiver.port'
import type { GiftwrapCursorStore } from '@/core/ports/driven/giftwrap-cursor-store.port'
import type { ExtraRecipient, IncomingRecipients } from '@/core/ports/driven/incoming-recipients.port'
import {
  DEEP_RESYNC_INTERVAL_MS,
  GIFTWRAP_OVERLAP_SEC,
  createGiftwrapCursorRecord,
  giftwrapCursorKey,
  toSinceSec,
} from '@/core/domain/giftwrap-cursor'

const WALLET = 'b'.repeat(64)
const INBOX = 'c'.repeat(64)
const OLD = 'd'.repeat(64)
const PARAMS = { privateKey: 'a'.repeat(64), publicKey: WALLET, relays: ['wss://r'] }
const msg = (eventId: string, sender = 'friend'): UnwrappedMessage =>
  ({ eventId, sender, kind: 14, createdAt: 1, content: 'x' }) as unknown as UnwrappedMessage

function setup(extra: ExtraRecipient[] | (() => ExtraRecipient[]) = [], isBlocked: (p: string) => Promise<boolean> = async () => false) {
  const nostr = {
    fetchGiftWraps: vi.fn().mockResolvedValue([]),
    sendGiftWrap: vi.fn().mockResolvedValue({ id: 'anchor-event' }),
  } as unknown as NostrGateway
  const anchorStore: AnchorStore = {
    getCachedAnchor: vi.fn().mockReturnValue({ timestamp: Math.floor(Date.now() / 1000), eventId: 'e', cachedAt: Date.now() }),
    setCachedAnchor: vi.fn(),
    clearCachedAnchor: vi.fn(),
  }
  const recoveryStore: RecoveryStore = {
    getAnchor: vi.fn().mockResolvedValue(null),
    saveAnchor: vi.fn().mockResolvedValue(undefined),
    isProcessed: vi.fn().mockResolvedValue(false),
    markProcessed: vi.fn().mockResolvedValue(undefined),
  }
  const failedIncomingStore = {
    getRetryable: vi.fn().mockResolvedValue([]),
    findAll: vi.fn().mockResolvedValue([]),
    save: vi.fn(), update: vi.fn(), delete: vi.fn(), markAsNonRetryable: vi.fn(), cleanupNonRetryable: vi.fn(),
  } as unknown as FailedIncomingStore
  const cursorStore: GiftwrapCursorStore = {
    load: vi.fn().mockResolvedValue(null),
    markAttempt: vi.fn().mockResolvedValue(undefined),
    markRelayEose: vi.fn().mockResolvedValue(undefined),
    markFullSync: vi.fn().mockResolvedValue(undefined),
    markDeepResync: vi.fn().mockResolvedValue(undefined),
  }
  const route = vi.fn().mockResolvedValue(undefined)
  const recipients: IncomingRecipients = { extra: () => (typeof extra === 'function' ? extra() : extra), isBlocked }
  const service = new RecoveryService(
    nostr, anchorStore, recoveryStore, failedIncomingStore,
    { receiveToken: vi.fn() } as unknown as TokenReceiver,
    { route }, undefined, undefined, cursorStore, recipients,
  )
  return { service, nostr, route, cursorStore, anchorStore, recoveryStore }
}

const inbox: ExtraRecipient = { pubkey: INBOX, secret: 'inbox-secret' }
const retired: ExtraRecipient = { pubkey: OLD, secret: 'old-secret', unlessBlocked: true }
const fetched = (nostr: NostrGateway) => vi.mocked(nostr.fetchGiftWraps).mock.calls.map(([p]) => p)

/** The deep marker of `pubkey` is old enough that a deep resync is due. */
function dueFor(cursorStore: GiftwrapCursorStore, ...due: string[]) {
  const oldDeep = Date.now() - DEEP_RESYNC_INTERVAL_MS - 60_000
  vi.mocked(cursorStore.load).mockImplementation(async (key: string) => {
    const pubkey = [WALLET, INBOX, OLD].find((p) => giftwrapCursorKey(p) === key)!
    const at = due.includes(pubkey) ? oldDeep : Date.now()
    return { ...createGiftwrapCursorRecord(key, at), deepResyncAtMs: at }
  })
  return oldDeep
}

describe('RecoveryService with receive keys', () => {
  describe('syncAll', () => {
    it('reads only the wallet key when there is no receive key', async () => {
      const { service, nostr } = setup()

      await service.syncAll(PARAMS)

      expect(fetched(nostr)).toHaveLength(1)
      expect(fetched(nostr)[0]).toMatchObject({ recipientPubkey: WALLET })
      expect(fetched(nostr)[0]).not.toHaveProperty('recipientSecret')
    })

    it('reads each receive key with its own secret and its own cursor, after the wallet key', async () => {
      const { service, nostr } = setup([inbox, retired])

      await service.syncAll(PARAMS)

      const calls = fetched(nostr)
      expect(calls.map((c) => c.recipientPubkey)).toEqual([WALLET, INBOX, OLD])
      expect(calls[1]).toMatchObject({ recipientSecret: 'inbox-secret', cursor: { key: giftwrapCursorKey(INBOX), fullReplay: false } })
      expect(calls[2]).toMatchObject({ recipientSecret: 'old-secret', cursor: { key: giftwrapCursorKey(OLD), fullReplay: false } })
      expect(calls[0]).not.toHaveProperty('recipientSecret')
    })

    it('replays all keys in full after a reinstall', async () => {
      const { service, nostr, anchorStore } = setup([inbox])
      vi.mocked(anchorStore.getCachedAnchor).mockReturnValue(null)
      const anchor = { eventId: 'a', sender: WALLET, kind: 14, createdAt: 0, content: JSON.stringify({ type: 'zappi-anchor', v: 1, timestamp: Math.floor(Date.now() / 1000) }) }
      vi.mocked(nostr.fetchGiftWraps).mockResolvedValueOnce([anchor as never]).mockResolvedValue([])

      await service.syncAll(PARAMS)

      const calls = fetched(nostr)
      expect(calls[0]).not.toHaveProperty('cursor') // looking for an anchor
      expect(calls[1]).toMatchObject({ recipientPubkey: WALLET, cursor: { fullReplay: true } })
      expect(calls[2]).toMatchObject({ recipientPubkey: INBOX, cursor: { fullReplay: true } })
    })

    it('sends what a receive key held to the handlers as recovery, like the wallet key', async () => {
      const { service, nostr, route } = setup([inbox])
      vi.mocked(nostr.fetchGiftWraps).mockImplementation(async (p) => (p.recipientPubkey === INBOX ? [msg('on-inbox')] : [msg('on-wallet')]))

      await service.syncAll(PARAMS)

      expect(route.mock.calls.map(([m, ctx]) => [m.eventId, ctx])).toEqual([
        ['on-wallet', { source: 'recovery' }],
        ['on-inbox', { source: 'recovery' }],
      ])
    })

    it('skips a message the recovery already has, on a receive key too', async () => {
      const { service, nostr, route, recoveryStore } = setup([inbox])
      vi.mocked(nostr.fetchGiftWraps).mockImplementation(async (p) => (p.recipientPubkey === INBOX ? [msg('seen-before')] : []))
      vi.mocked(recoveryStore.isProcessed).mockResolvedValue(true)

      await service.syncAll(PARAMS)

      expect(route).not.toHaveBeenCalled()
    })

    it('saves the sync anchor once for the whole run, not once per key', async () => {
      const { service, recoveryStore } = setup([inbox, retired])

      await service.syncAll(PARAMS)

      expect(recoveryStore.saveAnchor).toHaveBeenCalledOnce()
    })

    describe('a key marked unless-blocked', () => {
      const run = async (isBlocked: (p: string) => Promise<boolean>, sender: string) => {
        const { service, nostr, route } = setup([retired], isBlocked)
        vi.mocked(nostr.fetchGiftWraps).mockImplementation(async (p) => (p.recipientPubkey === OLD ? [msg('on-old', sender)] : []))
        await service.syncAll(PARAMS)
        return route
      }

      it('takes what someone not blocked wrote to it', async () => {
        expect(await run(async () => false, 'friend')).toHaveBeenCalledOnce()
      })

      it('does not take what someone I blocked wrote to it', async () => {
        expect(await run(async (p) => p === 'blocked-one', 'blocked-one')).not.toHaveBeenCalled()
      })

      it('does not take it when asking who is blocked fails', async () => {
        expect(await run(async () => { throw new Error('db closed') }, 'friend')).not.toHaveBeenCalled()
      })

      it('asks about the sender of the message', async () => {
        const isBlocked = vi.fn().mockResolvedValue(false)

        await run(isBlocked, 'the-sender')

        expect(isBlocked).toHaveBeenCalledExactlyOnceWith('the-sender')
      })
    })

    it('does not hold back what a blocked sender wrote to the wallet key or the current key, as before', async () => {
      const { service, nostr, route } = setup([inbox], async () => true)
      vi.mocked(nostr.fetchGiftWraps).mockResolvedValue([msg('m', 'blocked-one')])

      await service.syncAll(PARAMS)

      expect(route).toHaveBeenCalledTimes(2)
    })

    it('goes on to the next key and tells about the failure when a receive key cannot be read', async () => {
      const { service, nostr, route } = setup([inbox, retired])
      vi.mocked(nostr.fetchGiftWraps).mockImplementation(async (p) => {
        if (p.recipientPubkey === INBOX) throw new Error('relay down')
        return p.recipientPubkey === OLD ? [msg('on-old')] : [msg('on-wallet')]
      })

      const result = await service.syncAll(PARAMS)

      expect(route.mock.calls.map(([m]) => m.eventId)).toEqual(['on-wallet', 'on-old'])
      expect(result.errors.some((e) => e.includes('receive key') && e.includes(INBOX.slice(0, 8)))).toBe(true)
    })

    it('still fails the sync when the wallet key cannot be read, as before', async () => {
      const { service, nostr } = setup([inbox])
      vi.mocked(nostr.fetchGiftWraps).mockRejectedValue(new Error('relay down'))

      await expect(service.syncAll(PARAMS)).rejects.toThrow('relay down')
    })

    it('stays busy while a receive key is still being read, so a second sync is told one is running', async () => {
      const { service, nostr } = setup([inbox])
      let release: () => void = () => {}
      vi.mocked(nostr.fetchGiftWraps).mockImplementation((p) =>
        p.recipientPubkey === INBOX ? new Promise((resolve) => { release = () => resolve([]) }) : Promise.resolve([]),
      )

      const first = service.syncAll(PARAMS)
      await vi.waitFor(() => expect(fetched(nostr).some((c) => c.recipientPubkey === INBOX)).toBe(true))
      const second = await service.reconstructState(PARAMS)
      release()
      await first

      expect(second.errors).toContain('Sync already in progress')
    })
  })

  describe('deep resync', () => {
    it('runs for the receive key that is due, and only for it', async () => {
      const { service, nostr, cursorStore } = setup([inbox])
      const oldDeep = dueFor(cursorStore, INBOX)

      await service.syncAll(PARAMS)

      const deep = fetched(nostr).filter((c) => c.sinceSecOverride !== undefined)
      expect(deep).toHaveLength(1)
      expect(deep[0]).toMatchObject({
        recipientPubkey: INBOX,
        recipientSecret: 'inbox-secret',
        sinceSecOverride: toSinceSec(oldDeep) - GIFTWRAP_OVERLAP_SEC,
      })
      expect(cursorStore.markDeepResync).toHaveBeenCalledExactlyOnceWith(giftwrapCursorKey(INBOX), expect.any(Number))
    })

    it('runs for the wallet key alone when only it is due', async () => {
      const { service, nostr, cursorStore } = setup([inbox])
      dueFor(cursorStore, WALLET)

      await service.syncAll(PARAMS)

      const deep = fetched(nostr).filter((c) => c.sinceSecOverride !== undefined)
      expect(deep.map((c) => c.recipientPubkey)).toEqual([WALLET])
      expect(cursorStore.markDeepResync).toHaveBeenCalledExactlyOnceWith(giftwrapCursorKey(WALLET), expect.any(Number))
    })

    it('runs for every key that is due, each with its own marker', async () => {
      const { service, nostr, cursorStore } = setup([inbox, retired])
      dueFor(cursorStore, WALLET, INBOX, OLD)

      await service.syncAll(PARAMS)

      const deep = fetched(nostr).filter((c) => c.sinceSecOverride !== undefined)
      expect(deep.map((c) => c.recipientPubkey)).toEqual([WALLET, INBOX, OLD])
      expect(vi.mocked(cursorStore.markDeepResync).mock.calls.map(([k]) => k)).toEqual([WALLET, INBOX, OLD].map(giftwrapCursorKey))
    })

    it('does nothing when no key is due', async () => {
      const { service, nostr, cursorStore } = setup([inbox, retired])
      dueFor(cursorStore)

      await service.syncAll(PARAMS)

      expect(fetched(nostr).filter((c) => c.sinceSecOverride !== undefined)).toEqual([])
      expect(cursorStore.markDeepResync).not.toHaveBeenCalled()
    })

    it('does not move the marker of a receive key whose deep fetch failed, but moves the others', async () => {
      const { service, nostr, cursorStore } = setup([inbox])
      dueFor(cursorStore, WALLET, INBOX)
      vi.mocked(nostr.fetchGiftWraps).mockImplementation(async (p) => {
        if (p.sinceSecOverride !== undefined && p.recipientPubkey === INBOX) throw new Error('relay down')
        return []
      })

      const result = await service.syncAll(PARAMS)

      expect(vi.mocked(cursorStore.markDeepResync).mock.calls.map(([k]) => k)).toEqual([giftwrapCursorKey(WALLET)])
      expect(result.errors.length).toBeGreaterThan(0)
    })

    it('goes on to the receive keys that are due when the wallet key fails, and tells about it', async () => {
      const { service, nostr, cursorStore, route } = setup([inbox])
      dueFor(cursorStore, WALLET, INBOX)
      vi.mocked(nostr.fetchGiftWraps).mockImplementation(async (p) => {
        if (p.sinceSecOverride !== undefined && p.recipientPubkey === WALLET) throw new Error('relay down')
        return p.sinceSecOverride !== undefined && p.recipientPubkey === INBOX ? [msg('deep-inbox')] : []
      })

      const result = await service.syncAll(PARAMS)

      expect(route.mock.calls.map(([m]) => m.eventId)).toEqual(['deep-inbox'])
      expect(vi.mocked(cursorStore.markDeepResync).mock.calls.map(([k]) => k)).toEqual([giftwrapCursorKey(INBOX)])
      expect(result.errors.some((e) => e.includes('Deep resync failed') && e.includes(WALLET.slice(0, 8)))).toBe(true)
    })

    it('applies the blocked filter in a deep resync too', async () => {
      const { service, nostr, cursorStore, route } = setup([retired], async () => true)
      dueFor(cursorStore, OLD)
      vi.mocked(nostr.fetchGiftWraps).mockImplementation(async (p) => (p.recipientPubkey === OLD ? [msg('on-old', 'blocked-one')] : []))

      await service.syncAll(PARAMS)

      expect(route).not.toHaveBeenCalled()
    })

    it('reads the window of that key only, so another key’s window does not leak into it', async () => {
      const { service, nostr, cursorStore } = setup([inbox])
      dueFor(cursorStore, INBOX)

      await service.syncAll(PARAMS)

      const ordinary = fetched(nostr).filter((c) => c.sinceSecOverride === undefined)
      expect(ordinary.map((c) => c.recipientPubkey)).toEqual([WALLET, INBOX])
    })
  })

  describe('resyncFull', () => {
    it('replays every key in full and resets each one’s deep-resync clock', async () => {
      const { service, nostr, cursorStore } = setup([inbox, retired])

      await service.resyncFull(PARAMS)

      expect(fetched(nostr).map((c) => [c.recipientPubkey, (c.cursor as { fullReplay?: boolean }).fullReplay])).toEqual([
        [WALLET, true], [INBOX, true], [OLD, true],
      ])
      expect(vi.mocked(cursorStore.markDeepResync).mock.calls.map(([k]) => k)).toEqual([WALLET, INBOX, OLD].map(giftwrapCursorKey))
    })

    it('marks the keys it read, even when the keys changed while it was reading', async () => {
      let extra: ExtraRecipient[] = [inbox]
      const { service, nostr, cursorStore } = setup(() => extra)
      vi.mocked(nostr.fetchGiftWraps).mockImplementation(async () => { extra = [retired]; return [] }) // a key was replaced during the read

      await service.resyncFull(PARAMS)

      expect(vi.mocked(cursorStore.markDeepResync).mock.calls.map(([k]) => k)).toEqual([WALLET, INBOX].map(giftwrapCursorKey))
    })

    it('resets no clock when a receive key could not be read', async () => {
      const { service, nostr, cursorStore } = setup([inbox])
      vi.mocked(nostr.fetchGiftWraps).mockImplementation(async (p) => {
        if (p.recipientPubkey === INBOX) throw new Error('relay down')
        return []
      })

      await service.resyncFull(PARAMS)

      expect(cursorStore.markDeepResync).not.toHaveBeenCalled()
    })
  })
})
