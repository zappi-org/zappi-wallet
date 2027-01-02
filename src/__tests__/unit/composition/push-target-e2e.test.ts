/**
 * The push target from the device to the server, with the real adapter, cache, card code and
 * sealing (only the browser, the network and the clock are faked):
 *   push turned on -> subscription sealed -> cached -> on my card -> friend reads the card -> the
 *   server opens the target and gets the very subscription the browser made.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { openPushTarget, pushServerPubkey } from 'kkachi/push-target'
import { PushTargetCache, type PushTargetStorage } from '@/adapters/runtime/push-target-cache'
import { WebPushAdapter, urlBase64ToUint8Array, type PushBrowser, type KkachiConfig } from '@/adapters/runtime/web-push.adapter'
import { buildContactCard, parseContactCard, serializeContactCard } from '@/core/domain/contact-card'
import { CARD_REFRESH_DELAY_MS, CardRefresher } from '@/composition/card-refresher'

const VAPID = 'BHs0jGCNGgpxizWLWwEOeR4KqPCySV_evIfY_S_VRLumHvw0xqA6aDI2A6I-MBP1GfmCo3R5XJGR9jrvuyAuWng'
const serverSecret = secp256k1.utils.randomSecretKey()
const CONFIG: KkachiConfig = { serverUrl: 'https://kkachi.example', vapidPublicKey: VAPID, serverPubkey: pushServerPubkey(serverSecret), devTools: false }
const SETTINGS = { mints: ['https://mint.example'], relays: ['wss://relay.example'] }
const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url')

const memory = (): PushTargetStorage => {
  const data = new Map<string, string>()
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) }
}

/** Remembers what was last sent, as the app does, so only a real change of the card sends again. */
function sentStore() {
  let value: string | null = null
  return { get: () => value, set: (v: string) => { value = v } }
}

/** A real P-256 key and auth secret, as a browser would hand out. */
async function deviceSubscription(endpoint: string) {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair
  const p256dh = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const keys = { p256dh: b64u(p256dh), auth: b64u(crypto.getRandomValues(new Uint8Array(16))) }
  return { endpoint, keys }
}

function setup() {
  let current: Awaited<ReturnType<typeof deviceSubscription>> | null = null
  let permission: 'granted' | 'denied' = 'granted'
  const subscribe = vi.fn(async () => ({ toJSON: () => current, unsubscribe: vi.fn(), options: { applicationServerKey: urlBase64ToUint8Array(VAPID) } }))
  const browser: PushBrowser = {
    isSupported: () => true,
    permission: () => permission,
    requestPermission: async () => permission,
    getRegistration: async () =>
      ({
        pushManager: {
          getSubscription: async () => (current ? { toJSON: () => current, unsubscribe: vi.fn(async () => { current = null }), options: { applicationServerKey: urlBase64ToUint8Array(VAPID) } } : null),
          subscribe: async () => subscribe(),
        },
      }) as unknown as ServiceWorkerRegistration,
    showNotification: async () => undefined,
  }
  const cache = new PushTargetCache(memory())
  // real SDK (real sealing); only the HTTP call to the server is answered locally
  const adapter = new WebPushAdapter({
    config: CONFIG,
    identitySecretKey: new Uint8Array(32).fill(9),
    browser,
    pushTargetCache: cache,
    labelToken: async () => 'tok',
    storeLabel: async () => undefined,
    persistIntent: async () => undefined,
    readIntent: async () => null,
  })
  const sent: string[] = []
  const refresher = new CardRefresher(
    { sendCardToFriends: async () => { sent.push(serializeContactCard(buildContactCard({ ...SETTINGS, pushTarget: cache.get() }, Date.now()))); return { sent: 1, missed: [] } } },
    () => ({ ...SETTINGS, pushTarget: cache.get() }),
    (onChange) => cache.subscribe(onChange),
    sentStore(),
  )
  return { adapter, cache, refresher, sent, setDevice: (s: typeof current) => { current = s }, revoke: () => { permission = 'denied' } }
}

/** What a friend does with a card: read it, take the target, hand it to the server. */
const friendCarries = (card: string) => {
  const read = parseContactCard(card, Date.now())
  if (!read.ok) throw new Error(`friend refused the card: ${read.error}`)
  return read.value.pushTarget
}

describe('push target, device to server', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('a friend carries my target and the server opens it to the browser subscription', async () => {
    const t = setup()
    const device = await deviceSubscription('https://fcm.example/wpush/device-1')
    t.setDevice(device)
    t.refresher.start()

    await expect(t.adapter.enable()).resolves.toBe(true)
    await vi.advanceTimersByTimeAsync(CARD_REFRESH_DELAY_MS)

    expect(t.sent).toHaveLength(1) // turning push on sent my card once
    const carried = friendCarries(t.sent[0]!)
    expect(carried).toBeDefined()
    expect(carried!.length).toBe(1448)
    expect(JSON.stringify(t.sent[0])).not.toContain(device.endpoint) // the card never shows where I am
    expect(JSON.stringify(t.sent[0])).not.toContain(device.keys.auth)

    expect(openPushTarget(serverSecret, carried!)).toEqual(device)
    expect(openPushTarget(secp256k1.utils.randomSecretKey(), carried!)).toBeNull() // only that server
  })

  it('opening the app again does not change my card', async () => {
    const t = setup()
    t.setDevice(await deviceSubscription('https://fcm.example/wpush/device-1'))
    t.refresher.start()
    await t.adapter.enable()
    await vi.advanceTimersByTimeAsync(CARD_REFRESH_DELAY_MS)
    const first = t.cache.get()

    await t.adapter.sync()
    await t.adapter.sync()
    await vi.advanceTimersByTimeAsync(CARD_REFRESH_DELAY_MS)

    expect(t.cache.get()).toBe(first)
    expect(t.sent).toHaveLength(1)
  })

  it('a replaced subscription gives friends a new target that opens to the new subscription', async () => {
    const t = setup()
    t.setDevice(await deviceSubscription('https://fcm.example/wpush/device-1'))
    t.refresher.start()
    await t.adapter.enable()
    await vi.advanceTimersByTimeAsync(CARD_REFRESH_DELAY_MS)

    const replaced = await deviceSubscription('https://fcm.example/wpush/device-2')
    t.setDevice(replaced)
    await t.adapter.sync()
    await vi.advanceTimersByTimeAsync(CARD_REFRESH_DELAY_MS)

    expect(t.sent).toHaveLength(2)
    expect(openPushTarget(serverSecret, friendCarries(t.sent[1]!)!)).toEqual(replaced)
  })

  it('turning push off, or losing the permission, sends a card without a target', async () => {
    const off = setup()
    off.setDevice(await deviceSubscription('https://fcm.example/wpush/device-1'))
    off.refresher.start()
    await off.adapter.enable()
    await vi.advanceTimersByTimeAsync(CARD_REFRESH_DELAY_MS)
    await off.adapter.disable()
    await vi.advanceTimersByTimeAsync(CARD_REFRESH_DELAY_MS)
    expect(off.sent).toHaveLength(2)
    expect(friendCarries(off.sent[1]!)).toBeUndefined()

    const revoked = setup()
    revoked.setDevice(await deviceSubscription('https://fcm.example/wpush/device-1'))
    revoked.refresher.start()
    await revoked.adapter.enable()
    await vi.advanceTimersByTimeAsync(CARD_REFRESH_DELAY_MS)
    revoked.revoke()
    await revoked.adapter.sync()
    await vi.advanceTimersByTimeAsync(CARD_REFRESH_DELAY_MS)
    expect(friendCarries(revoked.sent.at(-1)!)).toBeUndefined()
  })

  it('an app that does not know the field still reads the card', async () => {
    const t = setup()
    t.setDevice(await deviceSubscription('https://fcm.example/wpush/device-1'))
    await t.adapter.enable()
    const card = JSON.parse(serializeContactCard(buildContactCard({ ...SETTINGS, pushTarget: t.cache.get() }, Date.now())))
    const { pushTarget: _unused, ...old } = card // what an older reader keeps
    expect(parseContactCard(JSON.stringify(old), Date.now()).ok).toBe(true)
  })
})
