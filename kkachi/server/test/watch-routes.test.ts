import { beforeEach, describe, expect, test } from 'bun:test'
import { buildSubscribeReq, GIFT_WRAP_KIND, type InboxPub, type PushMaterial } from 'kkachi/protocol'
import { createInboxSigner, nip98Header, type InboxSigner } from 'kkachi/register'
import { createRequestHandler } from '../src/server.ts'
import { createMemoryStore, type Store } from '../src/store.ts'
import { createRateLimiter } from '../src/rate-limit.ts'
import type { Config } from '../src/config.ts'

const seed = new Uint8Array(32).map((_, i) => (i * 7) % 256)
const HASH = 'a1'.repeat(32)
const HASH_2 = 'b2'.repeat(32)
const TXID = 'c3'.repeat(32)
const PUSH: PushMaterial = { endpoint: 'https://push.example/abc', keys: { p256dh: 'BP', auth: 'AU' } }
// NIP-98 events are stamped with the real clock (60 s skew), so "now" must be real too.
const NOW_MS = Math.floor(Date.now() / 1000) * 1000
const NOW_SEC = NOW_MS / 1000

function config(over: Partial<Config> = {}): Config {
  return {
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
    maxWatchesPerInbox: 2,
    ...over,
  }
}

let store: Store
let handle: (req: Request) => Promise<Response>
let signer: InboxSigner

const url = (path: string) => `http://localhost${path}`

async function call(
  method: string,
  path: string,
  opts: { body?: unknown; as?: InboxSigner | null } = {},
): Promise<Response> {
  const who = opts.as === undefined ? signer : opts.as
  const raw = opts.body === undefined ? undefined : JSON.stringify(opts.body)
  const headers: Record<string, string> = {}
  if (who) headers.authorization = await nip98Header(who, url(path), method, raw)
  return handle(new Request(url(path), { method, headers, body: raw }))
}

const putBody = (over: Record<string, unknown> = {}) => ({
  expiresAt: NOW_SEC + 3600,
  messages: { pending: 'tok-p', confirmed: 'tok-c' },
  ...over,
})

async function subscribe(as: InboxSigner = signer) {
  const res = await call('PUT', '/push/subscription', { body: buildSubscribeReq(as.inboxPub, PUSH), as })
  expect(res.status).toBe(200)
}

beforeEach(async () => {
  store = createMemoryStore()
  signer = await createInboxSigner(seed, '2026-09')
  handle = createRequestHandler({
    store,
    config: config(),
    now: () => NOW_MS,
    apiLimiter: createRateLimiter<string>({ capacity: 100, refillPerSec: 100 }, () => NOW_MS),
  })
})

describe('/push/subscription (REST)', () => {
  test('PUT registers like the legacy POST and GET reads it back', async () => {
    await subscribe()
    const res = await call('GET', '/push/subscription')
    expect(res.status).toBe(200)
    expect(((await res.json()) as { push: unknown }).push).toEqual(PUSH)
  })

  test('PUT rejects a signer that is not the filter inbox', async () => {
    const other = await createInboxSigner(seed, '2026-10')
    const res = await call('PUT', '/push/subscription', {
      body: buildSubscribeReq(other.inboxPub, PUSH),
    })
    expect(res.status).toBe(400)
  })

  test('DELETE removes the subscription and its watches, and is idempotent', async () => {
    await subscribe()
    await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody() })
    const res = await call('DELETE', '/push/subscription')
    expect(res.status).toBe(204)
    expect(await store.getSub(signer.inboxPub)).toBeUndefined()
    expect(await store.countWatches()).toBe(0)
    expect((await call('DELETE', '/push/subscription')).status).toBe(204)
  })

  test('the legacy POST routes still work', async () => {
    const body = JSON.stringify(buildSubscribeReq(signer.inboxPub, PUSH))
    const header = await nip98Header(signer, url('/push/subscribe'), 'POST', body)
    const res = await handle(new Request(url('/push/subscribe'), { method: 'POST', headers: { authorization: header }, body }))
    expect(res.status).toBe(200)
    const unsub = await nip98Header(signer, url('/push/unsubscribe'), 'POST')
    const gone = await handle(new Request(url('/push/unsubscribe'), { method: 'POST', headers: { authorization: unsub } }))
    expect(gone.status).toBe(200)
  })
})

describe('PUT /push/watches/{kind}/{target}', () => {
  test('requires auth', async () => {
    const res = await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody(), as: null })
    expect(res.status).toBe(401)
  })

  test('requires an existing subscription (the push endpoint comes from it)', async () => {
    const res = await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody() })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toBe('no subscription')
  })

  test('creates (201) then updates (200) idempotently', async () => {
    await subscribe()
    const first = await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody() })
    expect(first.status).toBe(201)
    const again = await call('PUT', `/push/watches/funding/${HASH}`, {
      body: putBody({ expiresAt: NOW_SEC + 7200 }),
    })
    expect(again.status).toBe(200)
    expect(await store.countWatches()).toBe(1)
    expect((await store.getWatch(signer.inboxPub, 'funding', HASH))?.expiresAt).toBe(NOW_SEC + 7200)
  })

  test('rejects an unknown kind, a malformed target and an invalid body', async () => {
    await subscribe()
    expect((await call('PUT', `/push/watches/claim/${HASH}`, { body: putBody() })).status).toBe(400)
    expect((await call('PUT', '/push/watches/funding/nope', { body: putBody() })).status).toBe(400)
    expect((await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody({ expiresAt: 5 }) })).status).toBe(400)
    // payout has no pending stage
    expect(
      (await call('PUT', `/push/watches/payout/${TXID}`, { body: putBody({ messages: { pending: 'x' } }) })).status,
    ).toBe(400)
  })

  test('caps live watches per inbox but still lets an existing one be updated', async () => {
    await subscribe()
    expect((await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody() })).status).toBe(201)
    expect((await call('PUT', `/push/watches/funding/${HASH_2}`, { body: putBody() })).status).toBe(201)
    const over = await call('PUT', `/push/watches/payout/${TXID}`, { body: putBody({ messages: { confirmed: 'c' } }) })
    expect(over.status).toBe(409)
    expect(((await over.json()) as { error: string }).error).toBe('watch limit reached')
    expect((await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody() })).status).toBe(200)
  })

  test('a signature for one target cannot be replayed against another', async () => {
    await subscribe()
    const body = JSON.stringify(putBody())
    const header = await nip98Header(signer, url(`/push/watches/funding/${HASH}`), 'PUT', body)
    const res = await handle(
      new Request(url(`/push/watches/funding/${HASH_2}`), { method: 'PUT', headers: { authorization: header }, body }),
    )
    expect(res.status).toBe(401)
  })

  test('is rate limited per signer', async () => {
    const limited = createRequestHandler({
      store,
      config: config(),
      now: () => NOW_MS,
      apiLimiter: createRateLimiter<string>({ capacity: 1, refillPerSec: 0 }, () => NOW_MS),
    })
    handle = limited
    const first = await call('GET', '/push/watches')
    const second = await call('GET', '/push/watches')
    expect([first.status, second.status]).toEqual([200, 429])
  })
})

describe('watch-only subscriptions and reminders', () => {
  test('PUT /push/subscription stores the watch-only flag', async () => {
    const res = await call('PUT', '/push/subscription', {
      body: buildSubscribeReq(signer.inboxPub, PUSH, { watchOnly: true }),
    })
    expect(res.status).toBe(200)
    expect((await store.getSub(signer.inboxPub))?.watchOnly).toBe(true)
  })

  test('a reminder is created with notifyAt and listed with it', async () => {
    await subscribe()
    const nonce = 'e5'.repeat(32)
    const body = { expiresAt: NOW_SEC + 7200, notifyAt: NOW_SEC + 900, messages: { due: 'tok' } }
    expect((await call('PUT', `/push/watches/reminder/${nonce}`, { body })).status).toBe(201)
    const got = await call('GET', `/push/watches/reminder/${nonce}`)
    expect(await got.json()).toEqual({ kind: 'reminder', target: nonce, expiresAt: NOW_SEC + 7200, notifyAt: NOW_SEC + 900 })
  })

  test('a reminder without notifyAt is refused', async () => {
    await subscribe()
    const body = { expiresAt: NOW_SEC + 7200, messages: { due: 'tok' } }
    expect((await call('PUT', `/push/watches/reminder/${'e5'.repeat(32)}`, { body })).status).toBe(400)
  })
})

describe('reading and deleting watches', () => {
  test('GET lists only the signer\'s watches, with the notified stage and without messages', async () => {
    await subscribe()
    const other = await createInboxSigner(seed, '2026-10')
    await subscribe(other)
    await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody() })
    await call('PUT', `/push/watches/funding/${HASH_2}`, { body: putBody(), as: other })
    await store.setWatchStage(signer.inboxPub, 'funding', HASH, 'pending')
    const res = await call('GET', '/push/watches')
    expect(await res.json()).toEqual({
      watches: [{ kind: 'funding', target: HASH, expiresAt: NOW_SEC + 3600, stage: 'pending' }],
    })
  })

  test('GET one: 200 when present, 404 when not', async () => {
    await subscribe()
    await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody() })
    const hit = await call('GET', `/push/watches/funding/${HASH}`)
    expect(hit.status).toBe(200)
    expect(await hit.json()).toEqual({ kind: 'funding', target: HASH, expiresAt: NOW_SEC + 3600 })
    expect((await call('GET', `/push/watches/funding/${HASH_2}`)).status).toBe(404)
  })

  test('DELETE is idempotent and only touches the signer\'s own watch', async () => {
    await subscribe()
    const other = await createInboxSigner(seed, '2026-10')
    await subscribe(other)
    await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody() })
    await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody(), as: other })
    expect((await call('DELETE', `/push/watches/funding/${HASH}`)).status).toBe(204)
    expect((await call('DELETE', `/push/watches/funding/${HASH}`)).status).toBe(204)
    expect(await store.getWatch(signer.inboxPub, 'funding', HASH)).toBeUndefined()
    expect(await store.getWatch(other.inboxPub, 'funding', HASH)).toBeDefined()
  })

  test('/healthz counts watches', async () => {
    await subscribe()
    await call('PUT', `/push/watches/funding/${HASH}`, { body: putBody() })
    const res = await handle(new Request(url('/healthz')))
    expect(await res.json()).toEqual({ ok: true, v: 2, records: 1, watches: 1 })
  })

  test('CORS allows PUT and DELETE', async () => {
    const cors = createRequestHandler({ store, config: config({ corsOrigins: ['https://app.test'] }), now: () => NOW_MS })
    const res = await cors(
      new Request(url('/push/watches'), { method: 'OPTIONS', headers: { origin: 'https://app.test' } }),
    )
    expect(res.headers.get('access-control-allow-methods')).toBe('GET, PUT, POST, DELETE, OPTIONS')
  })
})
