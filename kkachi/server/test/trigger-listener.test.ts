import { describe, expect, test } from 'bun:test'
import { generateSecretKey, getPublicKey, nip59 } from 'nostr-tools'
import { bytesToHex } from '@noble/hashes/utils.js'
import { GIFT_WRAP_KIND, type NostrEvent, type PushMaterial } from 'kkachi/protocol'
import { pushServerPubkey, sealPushTarget } from 'kkachi/push-target'
import { createPushTriggerWrap } from 'kkachi/trigger'
import { createMemoryStore } from '../src/store.ts'
import { createTriggerListener, type TriggerOutcome } from '../src/trigger-listener.ts'
import { PushGoneError, type PushSender } from '../src/push-sender.ts'
import type { FirehoseFilter, RelaySubscriber } from '../src/relay-client.ts'
import type { Config, TriggerConfig } from '../src/config.ts'

const NOW_MS = 1_700_000_000_000
const NOW = Math.floor(NOW_MS / 1000)

const serverKey = generateSecretKey()
const serverPub = pushServerPubkey(serverKey)
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const material = (endpoint = 'https://fcm.googleapis.com/fcm/send/abc'): PushMaterial => ({
  endpoint,
  keys: { p256dh: b64url(Uint8Array.from([4, ...crypto.getRandomValues(new Uint8Array(64))])), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) },
})
const sealed = (m = material()) => sealPushTarget(serverPub, m)

const trigger: TriggerConfig = {
  secretKey: bytesToHex(serverKey),
  backfillSec: 300,
  maxAgeSec: 600,
  ttlSec: 3600,
  rateBurst: 200,
  rateRefillPerMin: 6000,
  extraEndpointHosts: [],
}
const config = (over: Partial<TriggerConfig> = {}): Config & { trigger: TriggerConfig } => ({
  port: 0,
  relays: ['ws://relay.test'],
  trigger: { ...trigger, ...over },
  vapid: { publicKey: 'p', privateKey: 's', subject: 'mailto:x@y' },
  corsOrigins: [],
  pollBaseMs: 60_000,
  pollSpreadMs: 0,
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
})

type Sent = { sub: PushMaterial; payload: string; ttl?: number }
function setup(over: Partial<TriggerConfig> = {}, send?: (s: PushMaterial) => Promise<void>) {
  const sent: Sent[] = []
  const errors: unknown[] = []
  const store = createMemoryStore()
  const sender: PushSender = async (sub, payload, options) => {
    await send?.(sub)
    sent.push({ sub, payload, ttl: options?.ttl })
  }
  const listener = createTriggerListener({
    store,
    relayClient: { subscribe: () => ({ close() {} }) },
    sender,
    config: config(over),
    now: () => NOW_MS,
    onError: (e) => errors.push(e),
  })
  return { listener, sent, errors, store }
}

const wrap = (text?: string, m = material(), at = NOW, to = serverPub) =>
  createPushTriggerWrap(to, { target: sealed(m), ...(text ? { text } : {}) }, at)
// nostr-tools marks an event it signed as verified; one off the wire carries no such mark.
const wire = (e: NostrEvent): NostrEvent => JSON.parse(JSON.stringify(e))
const run = (l: ReturnType<typeof setup>['listener'], ev: NostrEvent): Promise<TriggerOutcome> => l.handle(ev)

describe('trigger listener', () => {
  test('wakes the device with the sender\'s text, passed on unread, and a ttl', async () => {
    const { listener, sent } = setup()
    const m = material()
    expect(await run(listener, wrap('c2VhbGVkLXRleHQ=', m))).toBe('pushed')
    expect(sent).toHaveLength(1)
    expect(sent[0]!.sub).toEqual(m)
    expect(JSON.parse(sent[0]!.payload)).toEqual({ v: 3, c: 'c2VhbGVkLXRleHQ=' })
    expect(sent[0]!.ttl).toBe(3600)
  })

  test('sends an empty text when the sender gave none', async () => {
    const { listener, sent } = setup()
    expect(await run(listener, wrap())).toBe('pushed')
    expect(JSON.parse(sent[0]!.payload)).toEqual({ v: 3, c: '' })
  })

  test('wakes a device once for a wrap that arrives twice', async () => {
    const { listener, sent } = setup()
    const w = wrap('x')
    expect(await run(listener, w)).toBe('pushed')
    expect(await run(listener, w)).toBe('duplicate')
    expect(sent).toHaveLength(1)
  })

  test('remembers a wrap across restarts through the store', async () => {
    const { listener, store, sent } = setup()
    const w = wrap('x')
    await run(listener, w)
    const again = createTriggerListener({
      store,
      relayClient: { subscribe: () => ({ close() {} }) },
      sender: async (sub, payload) => void sent.push({ sub, payload }),
      config: config(),
      now: () => NOW_MS,
    })
    expect(await run(again, w)).toBe('duplicate')
    expect(sent).toHaveLength(1)
  })

  test('refuses a wrap that is too old or from the future, so a stored wrap cannot be replayed', async () => {
    const { listener, sent } = setup()
    expect(await run(listener, wrap('x', material(), NOW - 601))).toBe('stale')
    expect(await run(listener, wrap('x', material(), NOW + 121))).toBe('stale')
    expect(await run(listener, wrap('x', material(), NOW - 600))).toBe('pushed')
    expect(sent).toHaveLength(1)
  })

  test('ignores a wrap addressed to someone else, or another kind', async () => {
    const { listener, sent } = setup()
    const other = getPublicKey(generateSecretKey())
    expect(await run(listener, wrap('x', material(), NOW, other))).toBe('not-a-trigger')
    expect(await run(listener, { ...wrap('x'), kind: 1 })).toBe('not-a-trigger')
    expect(sent).toHaveLength(0)
  })

  test('refuses a wrap whose signature does not match', async () => {
    const { listener, sent } = setup()
    const w = wrap('x')
    expect(await run(listener, { ...w, content: w.content.slice(0, -4) + 'AAAA' })).toBe('invalid')
    expect(sent).toHaveLength(0)
  })

  test('a forged copy of a wrap does not use up the real one\'s id', async () => {
    const { listener, sent } = setup()
    const w = wrap('x')
    expect(await run(listener, wire({ ...w, sig: 'f'.repeat(128) }))).toBe('invalid')
    expect(await run(listener, wire({ ...w, content: w.content.slice(0, -4) + 'AAAA' }))).toBe('invalid')
    expect(await run(listener, wire(w))).toBe('pushed')
    expect(sent).toHaveLength(1)
  })

  test('refuses a gift wrap that carries something other than a trigger', async () => {
    const { listener, sent } = setup()
    const chat = nip59.wrapEvent({ kind: 14, content: JSON.stringify({ v: 1, t: sealed() }), created_at: NOW, tags: [] }, generateSecretKey(), serverPub)
    expect(await run(listener, { ...chat, created_at: NOW } as unknown as NostrEvent)).toBe('invalid')
    expect(sent).toHaveLength(0)
  })

  test('refuses a target sealed to another key, or with something else inside', async () => {
    const { listener, sent } = setup()
    const otherServer = pushServerPubkey(generateSecretKey())
    const w = createPushTriggerWrap(serverPub, { target: sealPushTarget(otherServer, material()) }, NOW)
    expect(await run(listener, w)).toBe('invalid')
    expect(sent).toHaveLength(0)
  })

  test('refuses a push target that points at a host that is not a push service', async () => {
    const { listener, sent } = setup()
    for (const endpoint of ['https://127.0.0.1/x', 'https://169.254.169.254/latest', 'https://localhost/x', 'https://evil.example/x']) {
      expect(await run(listener, wrap('x', material(endpoint)))).toBe('host-refused')
    }
    expect(sent).toHaveLength(0)
  })

  test('allows a host the operator added', async () => {
    const { listener, sent } = setup({ extraEndpointHosts: ['push.example.org'] })
    expect(await run(listener, wrap('x', material('https://push.example.org/x')))).toBe('pushed')
    expect(sent).toHaveLength(1)
  })

  test('limits how often one device is woken, whoever asks', async () => {
    const { listener, sent } = setup()
    const m = material()
    const out: TriggerOutcome[] = []
    for (let i = 0; i < 8; i++) out.push(await run(listener, wrap('x', m)))
    expect(out.filter((o) => o === 'pushed')).toHaveLength(5)
    expect(out.filter((o) => o === 'target-limited')).toHaveLength(3)
    expect(sent).toHaveLength(5)
    expect(await run(listener, wrap('x', material('https://fcm.googleapis.com/fcm/send/other')))).toBe('pushed')
  })

  test('counts one device once however its target is sealed', async () => {
    const { listener } = setup()
    const m = material()
    const out: TriggerOutcome[] = []
    for (let i = 0; i < 7; i++) out.push(await run(listener, createPushTriggerWrap(serverPub, { target: sealPushTarget(serverPub, m) }, NOW)))
    expect(out.filter((o) => o === 'pushed')).toHaveLength(5)
  })

  test('limits how many triggers are handled at all', async () => {
    const { listener } = setup({ rateBurst: 3, rateRefillPerMin: 0 })
    const out: TriggerOutcome[] = []
    for (let i = 0; i < 5; i++) out.push(await run(listener, wrap('x')))
    expect(out).toEqual(['pushed', 'pushed', 'pushed', 'rate-limited', 'rate-limited'])
  })

  test('stops sending to a device the push service says is gone', async () => {
    let calls = 0
    const m = material()
    const { listener, sent, errors } = setup({}, async () => {
      calls++
      throw new PushGoneError(m.endpoint)
    })
    expect(await run(listener, wrap('x', m))).toBe('gone')
    expect(await run(listener, wrap('y', m))).toBe('gone')
    expect(calls).toBe(1)
    expect(sent).toHaveLength(0)
    expect(errors).toHaveLength(0)
  })

  test('reports a failed send and carries on', async () => {
    const { listener, errors } = setup({}, async () => {
      throw new Error('push service down')
    })
    expect(await run(listener, wrap('x'))).toBe('failed')
    expect(errors).toHaveLength(1)
  })

  test('handles a wrap once when two relays deliver it at the same moment', async () => {
    const { listener, sent } = setup()
    const w = wrap('x')
    const out = await Promise.all([run(listener, w), run(listener, w), run(listener, w)])
    expect(out.filter((o) => o === 'pushed')).toHaveLength(1)
    expect(sent).toHaveLength(1)
  })

  test('writes down only a wrap that opened as a trigger', async () => {
    const { listener, store } = setup()
    const junk = nip59.wrapEvent({ kind: 14, content: 'hi', created_at: NOW, tags: [] }, generateSecretKey(), serverPub) as unknown as NostrEvent
    const good = wrap('x')
    await run(listener, junk)
    await run(listener, good)
    const unseen = await store.filterUnseen([junk.id, good.id])
    expect(unseen.has(junk.id)).toBe(true)
    expect(unseen.has(good.id)).toBe(false)
  })

  test('counts a device once however its endpoint is spelled', async () => {
    const { listener } = setup()
    const out: TriggerOutcome[] = []
    for (const host of ['fcm.googleapis.com', 'FCM.GOOGLEAPIS.COM', 'fcm.googleapis.com:443', 'fcm.googleapis.com', 'fcm.googleapis.com', 'FCM.googleapis.com', 'fcm.GOOGLEAPIS.com:443']) {
      out.push(await run(listener, wrap('x', material(`https://${host}/fcm/send/same-device`))))
    }
    expect(out.filter((o) => o === 'pushed')).toHaveLength(5)
  })

  test('a failed send logs the status and not the receiver\'s endpoint', async () => {
    const m = material('https://fcm.googleapis.com/fcm/send/secret-device-token')
    const { listener, errors } = setup({}, async () => {
      throw Object.assign(new Error('Received unexpected response code'), { statusCode: 500, endpoint: m.endpoint })
    })
    expect(await run(listener, wrap('x', m))).toBe('failed')
    expect((errors[0] as Error).message).toBe('push failed (500)')
    expect(JSON.stringify(errors)).not.toContain('secret-device-token')
  })

  test('reopens the subscription now and then, from as far back as a trigger can still be fresh', () => {
    const calls: Array<{ filter: FirehoseFilter; closed: boolean }> = []
    const l = createTriggerListener({
      store: createMemoryStore(),
      relayClient: {
        subscribe(_r, filter) {
          const call = { filter, closed: false }
          calls.push(call)
          return { close: () => void (call.closed = true) }
        },
      },
      sender: async () => {},
      config: config(),
      now: () => NOW_MS,
      resubscribeEveryMs: 20,
    })
    l.start()
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        l.stop()
        expect(calls.length).toBeGreaterThanOrEqual(2)
        expect(calls[0]!.closed).toBe(true)
        expect(calls[0]!.filter.since).toBe(NOW - 300)
        expect(calls[1]!.filter.since).toBe(NOW - 600)
        resolve()
      }, 70),
    )
  })

  test('start listens for wraps to the server key from a little before now', () => {
    const calls: Array<{ relays: string[]; filter: FirehoseFilter }> = []
    const subscriber: RelaySubscriber = {
      subscribe(relays, filter) {
        calls.push({ relays, filter })
        return { close() {} }
      },
    }
    const l = createTriggerListener({ store: createMemoryStore(), relayClient: subscriber, sender: async () => {}, config: config(), now: () => NOW_MS })
    l.start()
    l.start()
    l.stop()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.relays).toEqual(['ws://relay.test'])
    expect(calls[0]!.filter).toEqual({ kinds: [GIFT_WRAP_KIND], '#p': [serverPub], since: NOW - 300 })
  })
})
