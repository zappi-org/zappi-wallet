import { beforeEach, describe, expect, test } from 'bun:test'
import { finalizeEvent } from 'nostr-tools'
import {
  buildSubscribeReq,
  GIFT_WRAP_KIND,
  HTTP_AUTH_KIND,
  isInboxPub,
  type InboxPub,
  type PushMaterial,
} from 'kkachi/protocol'
import { createInboxSigner, nip98Header } from 'kkachi/register'
import { deriveInboxPub } from 'kkachi/inbox-key'
import { createRequestHandler } from '../src/server.ts'
import { createMemoryStore, type Store } from '../src/store.ts'
import { createRateLimiter } from '../src/rate-limit.ts'
import type { Config } from '../src/config.ts'

const seed = new Uint8Array(32).map((_, i) => (i * 7) % 256)
const OTHER = ('9'.repeat(64)) as InboxPub
const SUB_URL = 'http://localhost/push/subscribe'
const UNSUB_URL = 'http://localhost/push/unsubscribe'

const PUSH: PushMaterial = {
  endpoint: 'https://push.example/abc',
  keys: { p256dh: 'BP', auth: 'AU' },
}
const PUSH_OTHER: PushMaterial = {
  endpoint: 'https://other.example/xyz',
  keys: { p256dh: 'X', auth: 'Y' },
}

function config(over: Partial<Config> = {}): Config {
  return {
    port: 0,
    relays: ['ws://relay.test'],
    vapid: { publicKey: 'p', privateKey: 's', subject: 'mailto:x@y' },
    corsOrigins: [],
    pollBaseMs: 60_000,
    pollSpreadMs: 15_000,
    pollLookbackSec: 2 * 24 * 60 * 60,
    pollLimit: 500,
    pollMaxPages: 10,
    pollMaxEvents: 5000,
    relayTimeoutMs: 10_000,
    allowedKinds: [GIFT_WRAP_KIND],
    maxPTags: 10,
    authMaxSkewSec: 60,
    pushRateBurst: 5,
    pushRateRefillPerMin: 5,
    apiRateBurst: 10,
    apiRateRefillPerMin: 10,
    maxSubs: 10_000,
    chainApiUrl: 'https://chain.test/api',
    chainTimeoutMs: 10_000,
    watchPollBaseMs: 30_000,
    watchPollSpreadMs: 10_000,
    maxWatchesPerInbox: 10,
    ...over,
  }
}

let store: Store
let handle: (req: Request) => Promise<Response>

beforeEach(() => {
  store = createMemoryStore()
  handle = createRequestHandler({ store, config: config() })
})

function post(
  handler: (req: Request) => Promise<Response>,
  opts: { body?: string; header?: string; url?: string } = {},
): Promise<Response> {
  const { body, header, url = SUB_URL } = opts
  return handler(
    new Request(url, {
      method: 'POST',
      headers: header ? { authorization: header } : {},
      body,
    }),
  )
}

async function signBody(
  inboxPub: InboxPub,
  push: PushMaterial = PUSH,
  opts?: { relays?: string[]; message?: string; kinds?: number[] },
  epoch = '2026-09',
): Promise<{ body: string; header: string }> {
  const signer = await createInboxSigner(seed, epoch)
  const body = JSON.stringify(buildSubscribeReq(inboxPub, push, opts))
  const header = await nip98Header(signer, SUB_URL, 'POST', body)
  return { body, header }
}

function toBase64(json: string): string {
  const bytes = new TextEncoder().encode(json)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

async function staleAuth(): Promise<{ body: string; header: string }> {
  const signer = await createInboxSigner(seed, '2026-09')
  const body = JSON.stringify(buildSubscribeReq(signer.inboxPub, PUSH))
  const event = finalizeEvent(
    {
      kind: HTTP_AUTH_KIND,
      created_at: 1,
      tags: [['u', SUB_URL], ['method', 'POST']],
      content: '',
    },
    signer.secretKey,
  )
  return { body, header: `Nostr ${toBase64(JSON.stringify(event))}` }
}

async function forgedAuth(): Promise<{ body: string; header: string }> {
  const inbox = await deriveInboxPub(seed, '2026-09')
  const { body, header } = await signBody(inbox)
  const event = JSON.parse(atob(header.slice('Nostr '.length)))
  event.sig = '0'.repeat(128)
  return { body, header: `Nostr ${toBase64(JSON.stringify(event))}` }
}

describe('GET /healthz', () => {
  test('reports ok and record count without auth', async () => {
    const res = await handle(new Request('http://localhost/healthz'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, v: 2, records: 0, watches: 0 })
  })
})

describe('GET /push/kinds', () => {
  test('returns the configured whitelist without auth', async () => {
    const res = await handle(new Request('http://localhost/push/kinds'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ kinds: [GIFT_WRAP_KIND] })
  })

  test('reflects ALLOWED_KINDS config', async () => {
    const h = createRequestHandler({ store, config: config({ allowedKinds: [GIFT_WRAP_KIND, 1, 7] }) })
    const res = await h(new Request('http://localhost/push/kinds'))
    expect(await res.json()).toEqual({ kinds: [GIFT_WRAP_KIND, 1, 7] })
  })
})

describe('GET /push/subscription', () => {
  const SUBS_URL = 'http://localhost/push/subscription'

  test('401 without NIP-98 auth', async () => {
    const res = await handle(new Request(SUBS_URL))
    expect(res.status).toBe(401)
  })

  test('404 when the signer has no subscription', async () => {
    const signer = await createInboxSigner(seed, '2026-09')
    const auth = await nip98Header(signer, SUBS_URL, 'GET')
    const res = await handle(new Request(SUBS_URL, { headers: { authorization: auth } }))
    expect(res.status).toBe(404)
  })

  test('returns the signer subscription after subscribe', async () => {
    const inbox = await deriveInboxPub(seed, '2026-09')
    const { body, header } = await signBody(inbox, PUSH, {
      message: '입출금',
      relays: ['wss://inbox.example'],
    })
    await post(handle, { body, header })
    const signer = await createInboxSigner(seed, '2026-09')
    const auth = await nip98Header(signer, SUBS_URL, 'GET')
    const res = await handle(new Request(SUBS_URL, { headers: { authorization: auth } }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      filter: { kinds: [GIFT_WRAP_KIND], '#p': [inbox] },
      push: PUSH,
      relays: ['wss://inbox.example'],
      message: '입출금',
    })
  })
})

describe('CORS (browser SDK)', () => {
  const ALLOW = ['https://localhost:5174', 'https://ui-macmini.local:5174']

  test('echoes the matching origin for preflight and request', async () => {
    const cors = createRequestHandler({ store, config: config({ corsOrigins: ALLOW }) })
    const pre = await cors(
      new Request(SUB_URL, {
        method: 'OPTIONS',
        headers: { origin: 'https://ui-macmini.local:5174' },
      }),
    )
    expect(pre.status).toBe(204)
    expect(pre.headers.get('access-control-allow-origin')).toBe('https://ui-macmini.local:5174')
    expect(pre.headers.get('access-control-allow-headers')).toContain('authorization')
    expect(pre.headers.get('vary')).toContain('origin')

    const res = await cors(
      new Request('http://localhost/healthz', { headers: { origin: 'https://localhost:5174' } }),
    )
    expect(res.headers.get('access-control-allow-origin')).toBe('https://localhost:5174')
  })

  test('does not set CORS for a disallowed origin', async () => {
    const cors = createRequestHandler({ store, config: config({ corsOrigins: ALLOW }) })
    const res = await cors(
      new Request('http://localhost/healthz', { headers: { origin: 'https://evil.example' } }),
    )
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('* allows any origin (still a single echoed value)', async () => {
    const cors = createRequestHandler({ store, config: config({ corsOrigins: ['*'] }) })
    const res = await cors(
      new Request('http://localhost/healthz', { headers: { origin: 'https://anything.example' } }),
    )
    expect(res.headers.get('access-control-allow-origin')).toBe('https://anything.example')
  })

  test('no CORS headers when not configured', async () => {
    const res = await handle(
      new Request('http://localhost/healthz', { headers: { origin: 'https://localhost:5174' } }),
    )
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })
})

describe('POST /push/subscribe — success', () => {
  test('registers a NIP-98 signed subscription', async () => {
    const inbox = await deriveInboxPub(seed, '2026-09')
    const { body, header } = await signBody(inbox)
    const res = await post(handle, { body, header })
    expect(res.status).toBe(200)
    expect(await store.countSubs()).toBe(1)
    expect(isInboxPub(inbox)).toBe(true)
    expect((await store.getSub(inbox))?.push).toEqual(PUSH)
  })

  test('stores per-subscriber inbox relays', async () => {
    const inbox = await deriveInboxPub(seed, '2026-09')
    const { body, header } = await signBody(inbox, PUSH, { relays: ['wss://inbox.example'] })
    expect((await post(handle, { body, header })).status).toBe(200)
    expect((await store.getSub(inbox))?.relays).toEqual(['wss://inbox.example'])
  })

  test('stores the registered push message', async () => {
    const inbox = await deriveInboxPub(seed, '2026-09')
    const { body, header } = await signBody(inbox, PUSH, { message: '입출금' })
    expect((await post(handle, { body, header })).status).toBe(200)
    expect((await store.getSub(inbox))?.message).toBe('입출금')
  })

  test('accepts a whitelisted non-1059 kind', async () => {
    const h = createRequestHandler({ store, config: config({ allowedKinds: [GIFT_WRAP_KIND, 1] }) })
    const inbox = await deriveInboxPub(seed, '2026-09')
    const { body, header } = await signBody(inbox, PUSH, { kinds: [1] })
    expect((await post(h, { body, header })).status).toBe(200)
    expect((await store.getSub(inbox))?.filter.kinds).toEqual([1])
  })

  test('rejects kinds outside the whitelist with the allowed list', async () => {
    const h = createRequestHandler({ store, config: config({ allowedKinds: [GIFT_WRAP_KIND, 1] }) })
    const inbox = await deriveInboxPub(seed, '2026-09')
    const { body, header } = await signBody(inbox, PUSH, { kinds: [7] })
    const res = await post(h, { body, header })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'kind not allowed', allowed: [GIFT_WRAP_KIND, 1] })
  })

  test('accepts local/private relays at registration (SSRF filtered at poll time)', async () => {
    const inbox = await deriveInboxPub(seed, '2026-09')
    const { body, header } = await signBody(inbox, PUSH, { relays: ['ws://127.0.0.1/relay'] })
    expect((await post(handle, { body, header })).status).toBe(200)
    expect((await store.getSub(inbox))?.relays).toEqual(['ws://127.0.0.1/relay'])
  })
})

describe('POST /push/subscribe — rejections', () => {
  const cases: Array<{ name: string; status: number; make: () => Promise<{ body?: string; header?: string }> }> = [
    {
      name: 'signer != filter #p',
      status: 400,
      make: () => signBody(OTHER),
    },
    {
      name: 'non-ws relay url',
      status: 400,
      make: async () =>
        signBody(await deriveInboxPub(seed, '2026-09'), PUSH, { relays: ['https://not-a-relay'] }),
    },
    {
      name: 'oversized message',
      status: 400,
      make: async () =>
        signBody(await deriveInboxPub(seed, '2026-09'), PUSH, { message: 'x'.repeat(129) }),
    },
    {
      name: 'tampered body (payload hash mismatch)',
      status: 401,
      make: async () => {
        const { body, header } = await signBody(await deriveInboxPub(seed, '2026-09'))
        return { body: JSON.stringify({ ...JSON.parse(body), push: PUSH_OTHER }), header }
      },
    },
    { name: 'stale NIP-98 event', status: 401, make: staleAuth },
    { name: 'forged signature', status: 401, make: forgedAuth },
    {
      name: 'malformed authorization header',
      status: 401,
      make: async () => ({ body: '{}', header: 'Bearer abc' }),
    },
    {
      name: 'invalid subscribe body',
      status: 400,
      make: async () => {
        const body = JSON.stringify({ nope: true })
        const header = await nip98Header(await createInboxSigner(seed, '2026-09'), SUB_URL, 'POST', body)
        return { body, header }
      },
    },
    {
      name: 'empty kinds array',
      status: 400,
      make: async () => {
        const inbox = await deriveInboxPub(seed, '2026-09')
        const signer = await createInboxSigner(seed, '2026-09')
        const body = JSON.stringify({
          filter: { kinds: [], '#p': [inbox] },
          push: PUSH,
        })
        const header = await nip98Header(signer, SUB_URL, 'POST', body)
        return { body, header }
      },
    },
  ]

  test('rejects invalid/unsafe requests with the expected status', async () => {
    for (const c of cases) {
      const { body, header } = await c.make()
      const res = await post(handle, { body, header })
      expect(res.status, c.name).toBe(c.status)
    }
  })

  test('GET is not routed', async () => {
    expect((await handle(new Request(SUB_URL))).status).toBe(404)
  })
})

describe('POST /push/subscribe — limits', () => {
  test('rate limits a signer (server self-protection)', async () => {
    const limited = createRequestHandler({
      store,
      config: config(),
      apiLimiter: createRateLimiter({ capacity: 2, refillPerSec: 0 }),
    })
    const { body, header } = await signBody(await deriveInboxPub(seed, '2026-09'))
    expect((await post(limited, { body, header })).status).toBe(200)
    expect((await post(limited, { body, header })).status).toBe(200)
    expect((await post(limited, { body, header })).status).toBe(429)
  })

  test('rejects new signer when subscription capacity is reached', async () => {
    const capped = createRequestHandler({ store, config: config(), maxSubs: 1 })
    const first = await signBody(await deriveInboxPub(seed, '2026-09'), PUSH, undefined, '2026-09')
    const second = await signBody(await deriveInboxPub(seed, '2026-10'), PUSH, undefined, '2026-10')
    expect((await post(capped, first)).status).toBe(200)
    expect((await post(capped, second)).status).toBe(503)
  })
})

describe('POST /push/unsubscribe', () => {
  test('removes the record for the signer', async () => {
    const inbox = await deriveInboxPub(seed, '2026-09')
    const { body, header } = await signBody(inbox)
    await post(handle, { body, header })
    expect(await store.countSubs()).toBe(1)

    const signer = await createInboxSigner(seed, '2026-09')
    const auth = await nip98Header(signer, UNSUB_URL, 'POST')
    const res = await post(handle, { header: auth, url: UNSUB_URL })
    expect(res.status).toBe(200)
    expect(await store.countSubs()).toBe(0)
  })
})
