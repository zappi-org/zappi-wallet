import { beforeEach, describe, expect, test } from 'bun:test'
import type { InboxPub, PushMaterial } from 'kkachi/protocol'
import { createMemoryStore, type Store } from '../src/store.ts'
import { createWatchPoller } from '../src/watch-poller.ts'
import { PushGoneError } from '../src/push-sender.ts'
import type { ChainClient } from '../src/chain-client.ts'
import type { ChainTx, ChainTxStatus } from '../src/core.ts'
import type { Config } from '../src/config.ts'

const INBOX = ('a'.repeat(64)) as InboxPub
const INBOX_2 = ('b'.repeat(64)) as InboxPub
const HASH = '1'.repeat(64)
const TXID = '2'.repeat(64)
const PUSH: PushMaterial = { endpoint: 'https://push.example/a', keys: { p256dh: 'BP', auth: 'AU' } }
const NOW_MS = 1_000_000_000

type Sent = { endpoint: string; payload: string }

function harness(chainOver: Partial<ChainClient> = {}) {
  const sent: Sent[] = []
  const errors: unknown[] = []
  const gone: string[] = []
  let tip = 100
  let txs: ChainTx[] = []
  let status: ChainTxStatus | undefined
  let senderError: Error | undefined
  const chain: ChainClient = {
    tipHeight: async () => tip,
    scripthashTxs: async () => txs,
    txStatus: async () => status,
    ...chainOver,
  }
  const poller = (store: Store) =>
    createWatchPoller({
      store,
      chain,
      sender: async (sub, payload) => {
        if (senderError) throw senderError
        sent.push({ endpoint: sub.endpoint, payload })
      },
      config: { watchPollBaseMs: 30_000, watchPollSpreadMs: 5_000 } as Config,
      now: () => NOW_MS,
      random: () => 0.5,
      onError: (e) => errors.push(e),
      onGone: (e) => gone.push(e),
    })
  return {
    sent,
    errors,
    gone,
    poller,
    setTip: (n: number) => (tip = n),
    setTxs: (t: ChainTx[]) => (txs = t),
    setStatus: (s: ChainTxStatus | undefined) => (status = s),
    failSender: (e: Error | undefined) => (senderError = e),
  }
}

let store: Store

async function seed(over: { kind?: 'funding' | 'payout'; target?: string; expiresAt?: number } = {}) {
  await store.upsertSub({
    inboxPub: INBOX,
    filter: { kinds: [1059], '#p': [INBOX] },
    push: PUSH,
    createdAt: 1,
  })
  await store.upsertWatch({
    inboxPub: INBOX,
    kind: over.kind ?? 'funding',
    target: over.target ?? HASH,
    expiresAt: over.expiresAt ?? NOW_MS / 1000 + 3600,
    messages: over.kind === 'payout' ? { confirmed: 'tok-c' } : { pending: 'tok-p', confirmed: 'tok-c' },
    createdAt: 1,
  })
}

const mempool = (): ChainTx[] => [{ txid: 't', status: { confirmed: false } }]
const mined = (height: number): ChainTx[] => [{ txid: 't', status: { confirmed: true, block_height: height } }]

beforeEach(() => {
  store = createMemoryStore()
})

describe('reminders', () => {
  async function seedReminder(notifyAtSec: number, expiresAtSec = notifyAtSec + 3600) {
    await store.upsertSub({
      inboxPub: INBOX,
      filter: { kinds: [1059], '#p': [INBOX] },
      push: PUSH,
      createdAt: 1,
    })
    await store.upsertWatch({
      inboxPub: INBOX,
      kind: 'reminder',
      target: '4'.repeat(64),
      expiresAt: expiresAtSec,
      notifyAt: notifyAtSec,
      messages: { due: 'tok-r' },
      createdAt: 1,
    })
  }

  test('is not pushed before its time', async () => {
    const h = harness()
    await seedReminder(NOW_MS / 1000 + 600)
    await h.poller(store).tick()
    expect(h.sent).toEqual([])
    expect(await store.countWatches()).toBe(1)
  })

  test('is pushed once when due, then removed', async () => {
    const h = harness()
    await seedReminder(NOW_MS / 1000 - 1, NOW_MS / 1000 + 60)
    const poller = h.poller(store)
    await poller.tick()
    await poller.tick()
    expect(h.sent.map((s) => JSON.parse(s.payload).m)).toEqual(['tok-r'])
    expect(await store.countWatches()).toBe(0)
  })

  test('never asks the chain, so it still fires while the chain API is down', async () => {
    const h = harness({
      tipHeight: async () => {
        throw new Error('offline')
      },
    })
    await seedReminder(NOW_MS / 1000 - 1, NOW_MS / 1000 + 60)
    await h.poller(store).tick()
    expect(h.sent.length).toBe(1)
    expect(h.errors).toEqual([])
  })
})

describe('watch-only subscriptions', () => {
  test('are removed once they hold no watches (after a grace period)', async () => {
    const h = harness()
    await store.upsertSub({
      inboxPub: INBOX,
      filter: { kinds: [1059], '#p': [INBOX] },
      push: PUSH,
      watchOnly: true,
      createdAt: NOW_MS - 20 * 60_000,
    })
    await store.upsertSub({
      inboxPub: INBOX_2,
      filter: { kinds: [1059], '#p': [INBOX_2] },
      push: PUSH,
      watchOnly: true,
      createdAt: NOW_MS - 60_000,
    })
    await h.poller(store).tick()
    expect(await store.getSub(INBOX)).toBeUndefined()
    expect(await store.getSub(INBOX_2)).toBeDefined()
  })
})

describe('watch poller', () => {
  test('does nothing while the script hash is unseen', async () => {
    const h = harness()
    await seed()
    const result = await h.poller(store).tick()
    expect(h.sent).toEqual([])
    expect(result.notified).toBe(0)
    expect(await store.countWatches()).toBe(1)
  })

  test('pushes the pending message once when the funding appears in the mempool', async () => {
    const h = harness()
    await seed()
    h.setTxs(mempool())
    const poller = h.poller(store)
    await poller.tick()
    await poller.tick()
    expect(h.sent).toEqual([{ endpoint: PUSH.endpoint, payload: JSON.stringify({ v: 2, m: 'tok-p' }) }])
    expect((await store.getWatch(INBOX, 'funding', HASH))?.lastStage).toBe('pending')
  })

  test('pushes confirmed after pending and removes the watch', async () => {
    const h = harness()
    await seed()
    const poller = h.poller(store)
    h.setTxs(mempool())
    await poller.tick()
    h.setTxs(mined(100))
    await poller.tick()
    expect(h.sent.map((s) => JSON.parse(s.payload).m)).toEqual(['tok-p', 'tok-c'])
    expect(await store.countWatches()).toBe(0)
  })

  test('goes straight to confirmed when the first sighting is already mined', async () => {
    const h = harness()
    await seed()
    h.setTxs(mined(99))
    await h.poller(store).tick()
    expect(h.sent.map((s) => JSON.parse(s.payload).m)).toEqual(['tok-c'])
    expect(await store.countWatches()).toBe(0)
  })

  test('a payout watch ignores the mempool and notifies on the first confirmation', async () => {
    const h = harness()
    await seed({ kind: 'payout', target: TXID })
    h.setStatus({ confirmed: false })
    const poller = h.poller(store)
    await poller.tick()
    expect(h.sent).toEqual([])
    h.setStatus({ confirmed: true, block_height: 100 })
    await poller.tick()
    expect(h.sent.map((s) => JSON.parse(s.payload).m)).toEqual(['tok-c'])
    expect(await store.countWatches()).toBe(0)
  })

  test('a failed push is retried next tick and does not advance the stage', async () => {
    const h = harness()
    await seed()
    h.setTxs(mempool())
    const poller = h.poller(store)
    h.failSender(new Error('push service down'))
    await poller.tick()
    expect(h.errors.length).toBe(1)
    expect((await store.getWatch(INBOX, 'funding', HASH))?.lastStage).toBeUndefined()
    h.failSender(undefined)
    await poller.tick()
    expect(h.sent.length).toBe(1)
  })

  test('a gone push endpoint drops the subscription and its watches', async () => {
    const h = harness()
    await seed()
    h.setTxs(mempool())
    h.failSender(new PushGoneError(PUSH.endpoint))
    await h.poller(store).tick()
    expect(h.gone).toEqual([PUSH.endpoint])
    expect(await store.getSub(INBOX)).toBeUndefined()
    expect(await store.countWatches()).toBe(0)
  })

  test('expired watches are removed without a lookup', async () => {
    let lookups = 0
    const h = harness({ scripthashTxs: async () => (lookups++, []) })
    await seed({ expiresAt: NOW_MS / 1000 - 1 })
    await h.poller(store).tick()
    expect(lookups).toBe(0)
    expect(await store.countWatches()).toBe(0)
  })

  test('a watch whose subscription vanished is dropped', async () => {
    const h = harness()
    await seed()
    await store.deleteSub(INBOX)
    await store.upsertWatch({
      inboxPub: INBOX_2,
      kind: 'funding',
      target: HASH,
      expiresAt: NOW_MS / 1000 + 100,
      messages: { confirmed: 'x' },
      createdAt: 1,
    })
    await h.poller(store).tick()
    expect(await store.countWatches()).toBe(0)
    expect(h.sent).toEqual([])
  })

  test('one failing lookup does not block the other watches', async () => {
    const h = harness({
      scripthashTxs: async (hash) => {
        if (hash === HASH) throw new Error('boom')
        return mined(99)
      },
    })
    await seed()
    await store.upsertWatch({
      inboxPub: INBOX,
      kind: 'funding',
      target: '3'.repeat(64),
      expiresAt: NOW_MS / 1000 + 3600,
      messages: { confirmed: 'ok' },
      createdAt: 1,
    })
    await h.poller(store).tick()
    expect(h.errors.length).toBe(1)
    expect(h.sent.map((s) => JSON.parse(s.payload).m)).toEqual(['ok'])
  })

  test('an unreachable chain API skips the tick and keeps every watch', async () => {
    const h = harness({ tipHeight: async () => { throw new Error('offline') } })
    await seed()
    await h.poller(store).tick()
    expect(h.errors.length).toBe(1)
    expect(await store.countWatches()).toBe(1)
  })
})
