/**
 * Shared Store contract suite. Run it against every adapter so operators can
 * trust that swapping SQLite <-> Postgres <-> memory preserves behavior.
 */

import { describe, expect, test, beforeEach } from 'bun:test'
import type { InboxPub } from 'kkachi/protocol'
import type { Store, StoredSub, StoredWatch } from '../src/store.ts'

const INBOX_A = ('a'.repeat(64)) as InboxPub
const INBOX_B = ('b'.repeat(64)) as InboxPub

function sub(inboxPub: InboxPub, over: Partial<StoredSub> = {}): StoredSub {
  return {
    inboxPub,
    filter: { kinds: [1059], '#p': [inboxPub] },
    push: { endpoint: 'https://push.example/x', keys: { p256dh: 'BP', auth: 'AU' } },
    createdAt: 100,
    ...over,
  }
}

const TARGET_1 = '1'.repeat(64)
const TARGET_2 = '2'.repeat(64)

function watch(inboxPub: InboxPub, over: Partial<StoredWatch> = {}): StoredWatch {
  return {
    inboxPub,
    kind: 'funding',
    target: TARGET_1,
    expiresAt: 1000,
    messages: { pending: 'tok-p', confirmed: 'tok-c' },
    createdAt: 100,
    ...over,
  }
}

export function runStoreContract(name: string, makeStore: () => Promise<Store>): void {
  describe(`Store contract: ${name}`, () => {
    let store: Store

    beforeEach(async () => {
      store = await makeStore()
    })

    test('upsert + get round-trips, including relays', async () => {
      await store.upsertSub(sub(INBOX_A, { relays: ['wss://inbox.example'] }))
      const got = await store.getSub(INBOX_A)
      expect(got?.inboxPub).toBe(INBOX_A)
      expect(got?.relays).toEqual(['wss://inbox.example'])
      expect(got?.push.endpoint).toBe('https://push.example/x')
      expect(got?.createdAt).toBe(100)
    })

    test('relays omitted stays omitted', async () => {
      await store.upsertSub(sub(INBOX_A))
      expect((await store.getSub(INBOX_A))?.relays).toBeUndefined()
    })

    test('upsert overwrites', async () => {
      await store.upsertSub(sub(INBOX_A, { createdAt: 1 }))
      await store.upsertSub(sub(INBOX_A, { createdAt: 2 }))
      expect((await store.getSub(INBOX_A))?.createdAt).toBe(2)
    })

    test('delete reports existence', async () => {
      await store.upsertSub(sub(INBOX_A))
      expect(await store.deleteSub(INBOX_A)).toBe(true)
      expect(await store.deleteSub(INBOX_A)).toBe(false)
      expect(await store.getSub(INBOX_A)).toBeUndefined()
    })

    test('list and count', async () => {
      await store.upsertSub(sub(INBOX_A))
      await store.upsertSub(sub(INBOX_B))
      expect((await store.listSubs()).map((s) => s.inboxPub).sort()).toEqual([INBOX_A, INBOX_B].sort())
      expect(await store.countSubs()).toBe(2)
    })

    test('filterUnseen then markSeen dedups', async () => {
      expect([...(await store.filterUnseen(['e1', 'e2']))].sort()).toEqual(['e1', 'e2'])
      await store.markSeen([{ id: 'e1', seenAt: 100 }])
      expect([...(await store.filterUnseen(['e1', 'e2']))]).toEqual(['e2'])
      // idempotent
      await store.markSeen([{ id: 'e1', seenAt: 100 }])
      expect([...(await store.filterUnseen(['e1']))]).toEqual([])
    })

    test('pruneSeen drops ids observed before cutoff', async () => {
      await store.markSeen([
        { id: 'old', seenAt: 10 },
        { id: 'new', seenAt: 90 },
      ])
      await store.pruneSeen(50)
      expect([...(await store.filterUnseen(['old', 'new']))]).toEqual(['old'])
    })

    test('watch upsert + get round-trips messages and starts with no stage', async () => {
      await store.upsertWatch(watch(INBOX_A))
      const got = await store.getWatch(INBOX_A, 'funding', TARGET_1)
      expect(got).toEqual(watch(INBOX_A))
      expect(got?.lastStage).toBeUndefined()
    })

    test('a watch is keyed by inbox, kind and target', async () => {
      await store.upsertWatch(watch(INBOX_A))
      await store.upsertWatch(watch(INBOX_A, { kind: 'payout', messages: { confirmed: 'c' } }))
      await store.upsertWatch(watch(INBOX_A, { target: TARGET_2 }))
      await store.upsertWatch(watch(INBOX_B))
      expect((await store.listWatches(INBOX_A)).length).toBe(3)
      expect((await store.listWatches(INBOX_B)).length).toBe(1)
      expect(await store.countWatches(INBOX_A)).toBe(3)
      expect(await store.countWatches()).toBe(4)
    })

    test('re-putting a watch updates expiry and messages but keeps the notified stage', async () => {
      await store.upsertWatch(watch(INBOX_A))
      await store.setWatchStage(INBOX_A, 'funding', TARGET_1, 'pending')
      await store.upsertWatch(watch(INBOX_A, { expiresAt: 2000, messages: { confirmed: 'new' } }))
      const got = await store.getWatch(INBOX_A, 'funding', TARGET_1)
      expect(got?.expiresAt).toBe(2000)
      expect(got?.messages).toEqual({ confirmed: 'new' })
      expect(got?.lastStage).toBe('pending')
    })

    test('deleteWatch reports existence', async () => {
      await store.upsertWatch(watch(INBOX_A))
      expect(await store.deleteWatch(INBOX_A, 'funding', TARGET_1)).toBe(true)
      expect(await store.deleteWatch(INBOX_A, 'funding', TARGET_1)).toBe(false)
    })

    test('deleteExpiredWatches drops only watches past their expiry', async () => {
      await store.upsertWatch(watch(INBOX_A, { expiresAt: 100 }))
      await store.upsertWatch(watch(INBOX_A, { target: TARGET_2, expiresAt: 500 }))
      expect(await store.deleteExpiredWatches(200)).toBe(1)
      expect((await store.listWatches(INBOX_A)).map((w) => w.target)).toEqual([TARGET_2])
    })

    test('deleting a subscription removes its watches', async () => {
      await store.upsertSub(sub(INBOX_A))
      await store.upsertSub(sub(INBOX_B))
      await store.upsertWatch(watch(INBOX_A))
      await store.upsertWatch(watch(INBOX_B))
      await store.deleteSub(INBOX_A)
      expect(await store.listWatches(INBOX_A)).toEqual([])
      expect((await store.listWatches(INBOX_B)).length).toBe(1)
    })

    test('a watch-only subscription round-trips and defaults to false', async () => {
      await store.upsertSub(sub(INBOX_A, { watchOnly: true }))
      await store.upsertSub(sub(INBOX_B))
      expect((await store.getSub(INBOX_A))?.watchOnly).toBe(true)
      expect((await store.getSub(INBOX_B))?.watchOnly).toBeUndefined()
    })

    test('a reminder watch keeps its notifyAt', async () => {
      await store.upsertWatch(
        watch(INBOX_A, { kind: 'reminder', messages: { due: 'tok' }, notifyAt: 500, expiresAt: 900 }),
      )
      expect((await store.getWatch(INBOX_A, 'reminder', TARGET_1))?.notifyAt).toBe(500)
      expect((await store.getWatch(INBOX_A, 'funding', TARGET_1))).toBeUndefined()
    })

    test('deleteIdleWatchOnlySubs drops old watch-only subscriptions with no watches left', async () => {
      await store.upsertSub(sub(INBOX_A, { watchOnly: true, createdAt: 10 }))
      await store.upsertSub(sub(INBOX_B, { watchOnly: true, createdAt: 10 }))
      await store.upsertWatch(watch(INBOX_B))
      const normal = ('c'.repeat(64)) as InboxPub
      await store.upsertSub(sub(normal, { createdAt: 10 }))
      expect(await store.deleteIdleWatchOnlySubs(100)).toBe(1)
      expect(await store.getSub(INBOX_A)).toBeUndefined()
      expect(await store.getSub(INBOX_B)).toBeDefined()
      // a regular subscription is never touched, even without watches
      expect(await store.getSub(normal)).toBeDefined()
    })

    test('deleteIdleWatchOnlySubs leaves a fresh watch-only subscription its grace period', async () => {
      await store.upsertSub(sub(INBOX_A, { watchOnly: true, createdAt: 95 }))
      expect(await store.deleteIdleWatchOnlySubs(90)).toBe(0)
      expect(await store.getSub(INBOX_A)).toBeDefined()
    })

    test('close is safe', async () => {
      await store.close()
      store = await makeStore()
    })
  })
}
