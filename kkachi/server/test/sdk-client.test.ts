/**
 * Contract test: the push-client SDK against the real request handler (fetch is
 * routed straight into it), so the SDK and the server cannot drift apart.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { GIFT_WRAP_KIND, type PushMaterial } from 'kkachi/protocol'
import {
  createInboxSigner,
  deleteSubscription,
  deleteWatch,
  getSubscription,
  getWatch,
  listWatches,
  putSubscription,
  putWatch,
  type InboxSigner,
} from 'kkachi/register'
import { createRequestHandler } from '../src/server.ts'
import { createMemoryStore, type Store } from '../src/store.ts'
import type { Config } from '../src/config.ts'

const BASE = 'https://kkachi.test'
const HASH = 'a1'.repeat(32)
const PUSH: PushMaterial = { endpoint: 'https://push.example/abc', keys: { p256dh: 'BP', auth: 'AU' } }
const NOW_SEC = Math.floor(Date.now() / 1000)

const config: Config = {
  port: 0,
  relays: ['ws://relay.test'],
  vapid: { publicKey: 'p', privateKey: 's', subject: 'mailto:x@y' },
  corsOrigins: [],
  pollBaseMs: 60_000,
  pollSpreadMs: 15_000,
  pollLookbackSec: 172_800,
  pollLimit: 500,
  pollMaxPages: 10,
  pollMaxEvents: 5000,
  relayTimeoutMs: 10_000,
  allowedKinds: [GIFT_WRAP_KIND],
  maxPTags: 10,
  authMaxSkewSec: 60,
  pushRateBurst: 5,
  pushRateRefillPerMin: 5,
  apiRateBurst: 100,
  apiRateRefillPerMin: 100,
  maxSubs: 10_000,
  chainApiUrl: 'https://chain.test/api',
  chainTimeoutMs: 10_000,
  watchPollBaseMs: 30_000,
  watchPollSpreadMs: 10_000,
  maxWatchesPerInbox: 10,
}

const realFetch = globalThis.fetch
let store: Store
let signer: InboxSigner

beforeEach(async () => {
  store = createMemoryStore()
  signer = await createInboxSigner(new Uint8Array(32).map((_, i) => i), '2026-09')
  const handle = createRequestHandler({ store, config })
  globalThis.fetch = ((input: Request | string | URL, init?: RequestInit) =>
    handle(new Request(input instanceof URL ? input.toString() : (input as string), init))) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
})

describe('push-client against the server', () => {
  test('subscription: put, get, delete', async () => {
    expect((await putSubscription(BASE, signer, PUSH, { message: 'tok' })).status).toBe(200)
    const got = await getSubscription(BASE, signer)
    expect(((await got.json()) as { message: string }).message).toBe('tok')
    expect((await deleteSubscription(BASE, signer)).status).toBe(204)
    expect((await getSubscription(BASE, signer)).status).toBe(404)
  })

  test('watch: put (201 then 200), get, list, delete', async () => {
    await putSubscription(BASE, signer, PUSH)
    const req = { expiresAt: NOW_SEC + 3600, messages: { pending: 'p', confirmed: 'c' } }
    expect((await putWatch(BASE, signer, 'funding', HASH, req)).status).toBe(201)
    expect((await putWatch(BASE, signer, 'funding', HASH, req)).status).toBe(200)
    expect((await getWatch(BASE, signer, 'funding', HASH)).status).toBe(200)
    const list = await listWatches(BASE, signer)
    expect(((await list.json()) as { watches: unknown[] }).watches.length).toBe(1)
    expect((await deleteWatch(BASE, signer, 'funding', HASH)).status).toBe(204)
    expect((await getWatch(BASE, signer, 'funding', HASH)).status).toBe(404)
  })

  test('a watch without a subscription is refused with 409', async () => {
    const req = { expiresAt: NOW_SEC + 3600, messages: { confirmed: 'c' } }
    expect((await putWatch(BASE, signer, 'payout', HASH, req)).status).toBe(409)
  })

  test('rejects a malformed target before any request is made', async () => {
    const req = { expiresAt: NOW_SEC + 3600, messages: { confirmed: 'c' } }
    await expect(putWatch(BASE, signer, 'funding', 'nope', req)).rejects.toThrow(TypeError)
  })
})

describe('sdk: watch-only subscription and reminder', () => {
  test('putSubscription carries watchOnly and putWatch carries notifyAt', async () => {
    const res = await putSubscription(BASE, signer, PUSH, { watchOnly: true })
    expect(res.status).toBe(200)
    expect((await store.getSub(signer.inboxPub))?.watchOnly).toBe(true)
    const nonce = '9'.repeat(64)
    const put = await putWatch(BASE, signer, 'reminder', nonce, {
      expiresAt: NOW_SEC + 7200,
      notifyAt: NOW_SEC + 600,
      messages: { due: 'tok' },
    })
    expect(put.status).toBe(201)
    expect((await store.getWatch(signer.inboxPub, 'reminder', nonce))?.notifyAt).toBe(NOW_SEC + 600)
  })
})
