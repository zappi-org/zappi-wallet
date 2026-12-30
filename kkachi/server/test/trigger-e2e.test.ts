/**
 * Trigger path over a real websocket: a sender publishes a trigger wrap, the server's subscription receives it
 * from a relay, and the push service is called once with the sealed text. The relay here is a few lines of
 * NIP-01 (REQ / EVENT / CLOSE) so the test needs no network; the push service is a recording sender.
 */

import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SimplePool, generateSecretKey } from 'nostr-tools'
import { bytesToHex } from '@noble/hashes/utils.js'
import { GIFT_WRAP_KIND, type NostrEvent, type PushMaterial } from 'kkachi/protocol'
import { pushServerPubkey, sealPushTarget } from 'kkachi/push-target'
import { createPushTriggerWrap } from 'kkachi/trigger'
import { createMemoryStore } from '../src/store.ts'
import { createRelayClient } from '../src/relay-client.ts'
import { createTriggerListener } from '../src/trigger-listener.ts'
import type { Config } from '../src/config.ts'

type Sub = { ws: { send(data: string): void }; id: string; filter: { kinds?: number[]; '#p'?: string[]; since?: number } }
const stored: NostrEvent[] = []
const subs = new Set<Sub>()
const matches = (f: Sub['filter'], e: NostrEvent) =>
  (!f.kinds || f.kinds.includes(e.kind)) &&
  (!f['#p'] || e.tags.some((t) => t[0] === 'p' && f['#p']!.includes(t[1]!))) &&
  (f.since === undefined || e.created_at >= f.since)

let relay: ReturnType<typeof Bun.serve>
beforeAll(() => {
  relay = Bun.serve<undefined>({
    port: 0,
    fetch(req, server) {
      return server.upgrade(req, { data: undefined }) ? undefined : new Response('relay', { status: 426 })
    },
    websocket: {
      message(ws, raw) {
        const msg = JSON.parse(String(raw)) as [string, ...unknown[]]
        if (msg[0] === 'REQ') {
          const sub: Sub = { ws, id: msg[1] as string, filter: (msg[2] ?? {}) as Sub['filter'] }
          subs.add(sub)
          for (const e of stored) if (matches(sub.filter, e)) ws.send(JSON.stringify(['EVENT', sub.id, e]))
          ws.send(JSON.stringify(['EOSE', sub.id]))
        } else if (msg[0] === 'EVENT') {
          const e = msg[1] as NostrEvent
          stored.push(e)
          ws.send(JSON.stringify(['OK', e.id, true, '']))
          for (const s of subs) if (matches(s.filter, e)) s.ws.send(JSON.stringify(['EVENT', s.id, e]))
        } else if (msg[0] === 'CLOSE') {
          for (const s of subs) if (s.id === msg[1]) subs.delete(s)
        }
      },
      close(ws) {
        for (const s of subs) if (s.ws === ws) subs.delete(s)
      },
    },
  })
})
afterAll(() => relay.stop(true))

const wait = async (cond: () => boolean, ms = 3000) => {
  const end = Date.now() + ms
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 20))
}

test('a trigger published to a relay wakes the device once, with the sender\'s sealed text', async () => {
  const serverKey = generateSecretKey()
  const serverPub = pushServerPubkey(serverKey)
  const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const device: PushMaterial = {
    endpoint: 'https://web.push.apple.com/QAbc123',
    keys: { p256dh: b64url(Uint8Array.from([4, ...crypto.getRandomValues(new Uint8Array(64))])), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) },
  }
  const url = `ws://localhost:${relay.port}`
  const sent: Array<{ sub: PushMaterial; payload: string }> = []
  const client = createRelayClient(new SimplePool({ enableReconnect: true }))
  const config = {
    port: 0, relays: [url],
    trigger: { secretKey: bytesToHex(serverKey), backfillSec: 300, maxAgeSec: 600, ttlSec: 3600, rateBurst: 200, rateRefillPerMin: 6000, extraEndpointHosts: [] },
    vapid: { publicKey: 'p', privateKey: 's', subject: 'mailto:x@y' }, corsOrigins: [],
    pollBaseMs: 60_000, pollSpreadMs: 0, pollLookbackSec: 172_800, pollLimit: 500, pollMaxPages: 10, pollMaxEvents: 5000,
    relayTimeoutMs: 10_000, allowedKinds: [GIFT_WRAP_KIND], maxPTags: 10, authMaxSkewSec: 60,
    pushRateBurst: 5, pushRateRefillPerMin: 5, apiRateBurst: 10, apiRateRefillPerMin: 10, maxSubs: 10_000,
    chainApiUrl: 'https://chain.test/api', chainTimeoutMs: 10_000, watchPollBaseMs: 30_000, watchPollSpreadMs: 10_000, maxWatchesPerInbox: 10,
  } satisfies Config
  const listener = createTriggerListener({
    store: createMemoryStore(),
    relayClient: client,
    sender: async (sub, payload) => void sent.push({ sub, payload }),
    config,
  })
  listener.start()
  try {
    await wait(() => subs.size > 0)
    expect(subs.size).toBe(1)

    const nowSec = Math.floor(Date.now() / 1000)
    const target = sealPushTarget(serverPub, device)
    const publisher = new SimplePool()
    const wrap = createPushTriggerWrap(serverPub, { target, text: 'c2VhbGVkLWZvci10aGUtZGV2aWNl' }, nowSec)
    await Promise.all(publisher.publish([url], wrap as never))
    await Promise.all(publisher.publish([url], wrap as never)) // the same wrap again, as a second relay would send
    await Promise.all(publisher.publish([url], createPushTriggerWrap(serverPub, { target }, nowSec - 3600) as never)) // stored wrap replayed later

    await wait(() => sent.length >= 1)
    await new Promise((r) => setTimeout(r, 300))
    expect(sent).toHaveLength(1)
    expect(sent[0]!.sub).toEqual(device)
    expect(JSON.parse(sent[0]!.payload)).toEqual({ v: 3, c: 'c2VhbGVkLWZvci10aGUtZGV2aWNl' })
    publisher.close([url])
  } finally {
    listener.stop()
    client.close()
  }
})
