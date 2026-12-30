import { describe, expect, it, vi } from 'vitest'
import { getPublicKey, nip19 } from 'nostr-tools'
import {
  INCOMING_TAG,
  PUSH_KIND_NIP_1059,
  PUSH_LABEL_TITLE,
  PUSH_LABEL_ZAPPI_NIP_17,
  WebPushAdapter,
  readKkachiConfig,
  urlBase64ToUint8Array,
  type KkachiConfig,
  type PushBrowser,
  type PushDevOptions,
  type PushPermission,
  type PushSdk,
} from '@/adapters/runtime/web-push.adapter'
import type { PushMaterial } from 'kkachi/protocol'
import { PushTargetCache } from '@/adapters/runtime/push-target-cache'

const CONFIG: KkachiConfig = {
  serverUrl: 'http://localhost:8787',
  vapidPublicKey: 'BHs0jGCNGgpxizWLWwEOeR4KqPCySV_evIfY_S_VRLumHvw0xqA6aDI2A6I-MBP1GfmCo3R5XJGR9jrvuyAuWng',
  devTools: false,
}
const IDENTITY = new Uint8Array(32).fill(9)
const MATERIAL: PushMaterial = { endpoint: 'https://push.example/xyz', keys: { p256dh: 'p', auth: 'a' } }

type BrowserOptions = { permission?: PushPermission; request?: PushPermission; existing?: boolean; vapidMismatch?: boolean; noRegistration?: boolean }
type Spec = {
  name: string
  act?: 'sync'
  config?: KkachiConfig | null
  browser?: BrowserOptions
  sdk?: { status?: number; reject?: boolean; bad?: boolean }
  relays?: string[]
  opts?: PushDevOptions
  /** Sync-time persisted intent (or null = production defaults). */
  intent?: PushDevOptions | null
  ok?: boolean
  /** When set, the adapter keeps a sealed push target here. */
  cache?: PushTargetCache
  sub: number
  pm?: number
  unsub?: number
}

function harness(c: Spec) {
  const unsubscribe = vi.fn().mockResolvedValue(true)
  const key = c.browser?.vapidMismatch ? new Uint8Array([1, 2, 3]) : urlBase64ToUint8Array(CONFIG.vapidPublicKey)
  const subscription = { toJSON: () => MATERIAL, unsubscribe, options: { applicationServerKey: key } }
  const pushManager = c.browser?.noRegistration
    ? undefined
    : { getSubscription: vi.fn().mockResolvedValue(c.browser?.existing ? subscription : null), subscribe: vi.fn().mockResolvedValue(subscription) }
  const browser: PushBrowser = {
    isSupported: () => true,
    permission: () => c.browser?.permission ?? 'granted',
    requestPermission: vi.fn().mockResolvedValue(c.browser?.request ?? 'granted'),
    getRegistration: vi.fn().mockResolvedValue(pushManager ? ({ pushManager } as unknown as ServiceWorkerRegistration) : null),
    showNotification: vi.fn().mockResolvedValue(undefined),
  }
  const sdk: PushSdk = {
    subscribe: c.sdk?.reject ? vi.fn().mockRejectedValue(new TypeError('Load failed')) : vi.fn().mockResolvedValue(new Response('{}', { status: c.sdk?.status ?? 200 })),
    unsubscribe: vi.fn().mockResolvedValue(new Response('{}', { status: 200 })),
    parsePushMaterial: vi.fn(async (value: unknown) => (c.sdk?.bad ? null : (value as PushMaterial))),
    sealPushTarget: vi.fn(async () => 'sealed'),
    getSubscription: vi.fn().mockResolvedValue(new Response('{}', { status: 200 })),
    putWatch: vi.fn().mockResolvedValue(new Response('{}', { status: 201 })),
    putWatchOnlySubscription: vi.fn().mockResolvedValue(new Response('{}', { status: 200 })),
    deleteSubscription: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    deriveWatchSigner: vi.fn(async (_seed: Uint8Array, scope: string) => ({ inboxPub: scope as never, secretKey: new Uint8Array(32) })),
  }
  const labelToken = vi.fn().mockResolvedValue('label-token-abc')
  const storeLabel = vi.fn().mockResolvedValue(undefined)
  const persistIntent = vi.fn().mockResolvedValue(undefined)
  const readIntent = vi.fn().mockResolvedValue(c.intent === undefined ? null : c.intent)
  const adapter = new WebPushAdapter({ config: c.config === undefined ? CONFIG : c.config, identitySecretKey: IDENTITY, browser, sdk, labelToken, storeLabel, persistIntent, readIntent, pushTargetCache: c.cache })
  return { adapter, sdk, browser, pushManager, unsubscribe, storeLabel, persistIntent, readIntent }
}

const CASES: Spec[] = [
  { name: 'enable registers when permission granted', ok: true, sub: 1 },
  { name: 'enable returns false without config', config: null, ok: false, sub: 0 },
  { name: 'enable returns false when permission denied', browser: { request: 'denied' }, ok: false, sub: 0 },
  { name: 'enable returns false without an active service worker', browser: { noRegistration: true }, ok: false, sub: 0 },
  { name: 'enable returns false on invalid push material', sdk: { bad: true }, ok: false, sub: 0 },
  { name: 'enable returns false when the server rejects (401)', sdk: { status: 401 }, ok: false, sub: 1 },
  { name: 'enable returns false when the request throws', sdk: { reject: true }, ok: false, sub: 1 },
  { name: 'enable forwards the relay list', relays: ['wss://relay.example'], ok: true, sub: 1 },
  { name: 'enable reuses a subscription bound to the current VAPID key', browser: { existing: true }, ok: true, sub: 1, pm: 0 },
  { name: 'enable resubscribes when the VAPID key changed', browser: { existing: true, vapidMismatch: true }, ok: true, sub: 1, pm: 1, unsub: 1 },
  { name: 'sync skips when permission is not granted', act: 'sync', browser: { permission: 'denied' }, sub: 0 },
  { name: 'sync registers when permission is granted', act: 'sync', sub: 1 },
  { name: 'dev: token without label resolution (store off) shows payload as-is', opts: { obfuscate: true, store: false }, ok: true, sub: 1 },
  { name: 'dev: plaintext label registered verbatim', opts: { obfuscate: false, label: 'EDITABLE-LABEL' }, ok: true, sub: 1 },
  { name: 'dev: sync honors the persisted raw mode (store off)', act: 'sync', intent: { obfuscate: true, store: false }, sub: 1 },
  { name: 'dev: custom resolution title stored in mode 2', opts: { label: 'dsdasda', title: '테스트 타이틀' }, ok: true, sub: 1 },
]

describe('web-push helpers', () => {
  it('reads config from env and feature-gates on missing values', () => {
    expect(readKkachiConfig({})).toBeNull()
    expect(readKkachiConfig({ VITE_KKACHI_SERVER_URL: 'https://x' })).toBeNull()
    expect(readKkachiConfig({ VITE_KKACHI_SERVER_URL: 'https://x', VITE_KKACHI_VAPID_PUBLIC_KEY: 'k', VITE_KKACHI_DEV_TOOLS: '1' })).toEqual({ serverUrl: 'https://x', vapidPublicKey: 'k', devTools: true })
    expect(readKkachiConfig({ VITE_KKACHI_SERVER_URL: 'https://x', VITE_KKACHI_VAPID_PUBLIC_KEY: 'k' })?.devTools).toBe(false)
  })

  describe('the server identity', () => {
    const base = { VITE_KKACHI_SERVER_URL: 'https://x', VITE_KKACHI_VAPID_PUBLIC_KEY: 'k' }
    const KEY = 'ab'.repeat(32)
    const nprofile = (relays: string[], pubkey = KEY) => nip19.nprofileEncode({ pubkey, relays })

    it('takes the key and the relays from an nprofile', () => {
      const c = readKkachiConfig({ ...base, VITE_KKACHI_SERVER_NPROFILE: nprofile(['wss://a.example', 'wss://b.example']) })
      expect(c?.serverPubkey).toBe(KEY)
      expect(c?.triggerRelays).toEqual(['wss://a.example', 'wss://b.example'])
    })

    it('keeps only public wss relays, and at most five', () => {
      const c = readKkachiConfig({
        ...base,
        VITE_KKACHI_SERVER_NPROFILE: nprofile(['ws://insecure.example', 'wss://localhost', 'wss://127.0.0.1', 'https://a.example', ...Array.from({ length: 8 }, (_, i) => `wss://r${i}.example`)]),
      })
      expect(c?.triggerRelays).toEqual(['wss://r0.example', 'wss://r1.example', 'wss://r2.example', 'wss://r3.example', 'wss://r4.example'])
    })

    it('has a key but no relays to wake friends through when only a plain key is given', () => {
      const c = readKkachiConfig({ ...base, VITE_KKACHI_SERVER_PUBKEY: KEY.toUpperCase() })
      expect(c?.serverPubkey).toBe(KEY)
      expect(c?.triggerRelays).toBeUndefined()
    })

    it('has a key but no relays when the nprofile names none', () => {
      const c = readKkachiConfig({ ...base, VITE_KKACHI_SERVER_NPROFILE: nprofile([]) })
      expect(c?.serverPubkey).toBe(KEY)
      expect(c?.triggerRelays).toBeUndefined()
    })

    it('ignores an nprofile that is broken or is another kind of address, and uses the plain key', () => {
      const other = '9'.repeat(64)
      for (const bad of ['nprofile1garbage', nip19.npubEncode(other), 'wss://a.example']) {
        const c = readKkachiConfig({ ...base, VITE_KKACHI_SERVER_NPROFILE: bad, VITE_KKACHI_SERVER_PUBKEY: KEY })
        expect(c?.serverPubkey).toBe(KEY)
        expect(c?.triggerRelays).toBeUndefined()
      }
      expect(readKkachiConfig({ ...base, VITE_KKACHI_SERVER_NPROFILE: 'nprofile1garbage' })?.serverPubkey).toBeUndefined()
    })

    it('prefers the nprofile to the plain key when both are given', () => {
      const c = readKkachiConfig({ ...base, VITE_KKACHI_SERVER_NPROFILE: nprofile(['wss://a.example']), VITE_KKACHI_SERVER_PUBKEY: '9'.repeat(64) })
      expect(c?.serverPubkey).toBe(KEY)
    })
  })

  it('decodes base64url VAPID keys', () => {
    expect([...urlBase64ToUint8Array('SGVsbG8')]).toEqual([72, 101, 108, 108, 111])
  })
})

describe('WebPushAdapter enable()/sync()', () => {
  it.each(CASES)('$name', async (c) => {
    const h = harness(c)
    if (c.act === 'sync') await h.adapter.sync(c.relays)
    else await expect(h.adapter.enable(c.relays, c.opts)).resolves.toBe(c.ok)

    if (c.act === 'sync' && (c.browser?.permission ?? 'granted') === 'granted') expect(h.readIntent).toHaveBeenCalled()
    else if (c.opts !== undefined) expect(h.persistIntent).toHaveBeenCalledWith(c.opts)

    expect(h.sdk.subscribe).toHaveBeenCalledTimes(c.sub)
    if (c.pm !== undefined) expect(h.pushManager?.subscribe).toHaveBeenCalledTimes(c.pm)
    if (c.unsub !== undefined) expect(h.unsubscribe).toHaveBeenCalledTimes(c.unsub)
    if (c.sub > 0) {
      const called = (h.sdk.subscribe as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]
      const opts = c.opts ?? (c.act === 'sync' ? (c.intent ?? {}) : {})
      const expectedMessage = opts.obfuscate === false ? (opts.label ?? PUSH_LABEL_ZAPPI_NIP_17) : 'label-token-abc'
      expect(called[0]).toBe(CONFIG.serverUrl)
      expect(called[1]).toEqual(expect.objectContaining({ inboxPub: getPublicKey(IDENTITY) }))
      expect(called[2]).toBe(MATERIAL)
      expect(called[3]).toMatchObject({ kinds: [PUSH_KIND_NIP_1059], message: expectedMessage })
      if (c.relays) expect(called[3]).toMatchObject({ relays: c.relays })
      // 단일 레코드: mode 2 → 등록 타이틀(기본 '새 알림'), mode 1/평문 → null
      const expectedTitle =
        (opts.obfuscate ?? true) && (opts.store ?? true)
          ? (opts.title?.trim() || PUSH_LABEL_TITLE)
          : null
      expect(h.storeLabel).toHaveBeenCalledWith(expectedMessage, expectedTitle)
    }
  })
})

describe('WebPushAdapter disable()/notifyIncoming()', () => {
  it('disable drops the browser subscription and the server record', async () => {
    const h = harness({ name: 'x', browser: { existing: true }, sub: 0 })
    await h.adapter.disable()
    expect(h.unsubscribe).toHaveBeenCalledTimes(1)
    expect(h.sdk.unsubscribe).toHaveBeenCalledWith(CONFIG.serverUrl, expect.anything())
  })

  it.each([['granted', true], ['denied', false]])('notifyIncoming when permission=%s', async (permission, show) => {
    const h = harness({ name: 'x', browser: { permission: permission as PushPermission }, sub: 0 })
    await h.adapter.notifyIncoming('1000 sats received')
    if (show) expect(h.browser.showNotification).toHaveBeenCalledWith('1000 sats received', expect.objectContaining({ tag: INCOMING_TAG }))
    else expect(h.browser.showNotification).not.toHaveBeenCalled()
  })
})

describe('WebPushAdapter enableDetailed()', () => {
  const REASONS: Array<[string, Spec, string]> = [
    ['ok', { name: 'x', sub: 1 }, 'ok'],
    ['denied only when the permission request is refused', { name: 'x', browser: { request: 'denied' }, sub: 0 }, 'denied'],
    ['no-service-worker is not reported as a blocked permission', { name: 'x', browser: { noRegistration: true }, sub: 0 }, 'no-service-worker'],
    ['subscribe-failed on unusable push material', { name: 'x', sdk: { bad: true }, sub: 0 }, 'subscribe-failed'],
    ['server-rejected on a 401', { name: 'x', sdk: { status: 401 }, sub: 1 }, 'server-rejected'],
    ['server-rejected when the request throws', { name: 'x', sdk: { reject: true }, sub: 1 }, 'server-rejected'],
  ]

  it.each(REASONS)('%s', async (_n, spec, expected) => {
    const h = harness(spec)
    await expect(h.adapter.enableDetailed()).resolves.toBe(expected)
  })

  it('reports subscribe-failed when pushManager.subscribe throws (iOS)', async () => {
    const h = harness({ name: 'x', sub: 0 })
    ;(h.pushManager!.subscribe as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('NotAllowedError'))
    await expect(h.adapter.enableDetailed()).resolves.toBe('subscribe-failed')
  })

  it('rolls back the server record when registration fails after permission was granted', async () => {
    const h = harness({ name: 'x', sdk: { status: 500 }, sub: 1 })
    await h.adapter.enableDetailed()
    expect(h.sdk.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('does not roll back when permission was simply denied', async () => {
    const h = harness({ name: 'x', browser: { request: 'denied' }, sub: 0 })
    await h.adapter.enableDetailed()
    expect(h.sdk.unsubscribe).not.toHaveBeenCalled()
  })
})

describe('WebPushAdapter push target', () => {
  const SERVER_KEY = 'ab'.repeat(32)
  const WITH_KEY: KkachiConfig = { ...CONFIG, serverPubkey: SERVER_KEY }
  const memory = () => {
    const data = new Map<string, string>()
    return new PushTargetCache({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) })
  }
  const make = (over: Partial<Spec> = {}) => {
    const cache = over.cache ?? memory()
    const h = harness({ name: 'x', config: WITH_KEY, cache, browser: { existing: true }, sub: 0, ...over })
    // Like the real sealer, the result depends on the key and the subscription it is given.
    ;(h.sdk.sealPushTarget as ReturnType<typeof vi.fn>).mockImplementation(async (key: string, push: PushMaterial) => sealedFor(key, push.endpoint))
    return { cache, h }
  }
  const sealedFor = (key: string, endpoint: string) => `sealed:${key.slice(0, 2)}:${endpoint}`
  const CHANGED = {
    pushManager: {
      getSubscription: async () => ({
        toJSON: () => ({ ...MATERIAL, endpoint: 'https://push.example/other' }),
        unsubscribe: vi.fn(),
        options: { applicationServerKey: urlBase64ToUint8Array(CONFIG.vapidPublicKey) },
      }),
    },
  }

  it('seals the subscription to the server key when push is enabled', async () => {
    const { cache, h } = make()
    await expect(h.adapter.enable()).resolves.toBe(true)
    expect(h.sdk.sealPushTarget).toHaveBeenCalledWith(SERVER_KEY, MATERIAL)
    expect(cache.get()).toBe(sealedFor(SERVER_KEY, MATERIAL.endpoint))
  })

  it('keeps the same sealed string while the subscription is the same', async () => {
    const { cache, h } = make()
    ;(h.sdk.sealPushTarget as ReturnType<typeof vi.fn>).mockImplementation(async () => `s${Math.random()}`)
    await h.adapter.enable()
    const first = cache.get()
    await h.adapter.sync()
    await h.adapter.sync()
    expect(cache.get()).toBe(first)
    expect(h.sdk.sealPushTarget).toHaveBeenCalledTimes(1)
  })

  it('seals again when the browser subscription changed', async () => {
    const { cache, h } = make()
    await h.adapter.enable()
    const before = cache.get()
    ;(h.browser.getRegistration as ReturnType<typeof vi.fn>).mockResolvedValue(CHANGED)
    ;(h.sdk.parsePushMaterial as ReturnType<typeof vi.fn>).mockImplementation(async (v: unknown) => v as PushMaterial)
    await h.adapter.sync()
    expect(h.sdk.sealPushTarget).toHaveBeenCalledTimes(2)
    expect(cache.get()).toBe(sealedFor(SERVER_KEY, 'https://push.example/other'))
    expect(cache.get()).not.toBe(before)
  })

  it('keeps the held target through a one-off lookup failure, so friends are not sent two cards', async () => {
    const { cache, h } = make()
    await h.adapter.enable()
    const held = cache.get()
    const parse = h.sdk.parsePushMaterial as ReturnType<typeof vi.fn>
    parse.mockResolvedValueOnce(MATERIAL).mockRejectedValueOnce(new Error('lookup'))
    await h.adapter.sync()
    expect(cache.get()).toBe(held)
  })

  it('drops the held target when a new subscription cannot be sealed', async () => {
    const { cache, h } = make()
    await h.adapter.enable()
    ;(h.browser.getRegistration as ReturnType<typeof vi.fn>).mockResolvedValue(CHANGED)
    ;(h.sdk.parsePushMaterial as ReturnType<typeof vi.fn>).mockImplementation(async (v: unknown) => v as PushMaterial)
    ;(h.sdk.sealPushTarget as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'))
    await h.adapter.sync()
    expect(cache.get()).toBeUndefined() // the held one is for the old subscription
  })

  it('makes a new target when the server key changed, and drops it when the key is gone', async () => {
    const first = make()
    await first.h.adapter.enable()
    expect(first.cache.get()).toBe(sealedFor(SERVER_KEY, MATERIAL.endpoint))

    const rotated = make({ cache: first.cache, config: { ...CONFIG, serverPubkey: 'cd'.repeat(32) } })
    await rotated.h.adapter.sync()
    expect(first.cache.get()).toBe(sealedFor('cd'.repeat(32), MATERIAL.endpoint)) // the old one would not open on the new server

    const removed = make({ cache: first.cache, config: CONFIG }) // a build without the key
    await removed.h.adapter.sync()
    expect(first.cache.get()).toBeUndefined()
  })

  it('a different wallet on the same subscription does not reuse the target', async () => {
    const { cache, h } = make()
    await h.adapter.enable()
    const other = harness({ name: 'x', config: WITH_KEY, cache, browser: { existing: true }, sub: 0 })
    ;(other.sdk.sealPushTarget as ReturnType<typeof vi.fn>).mockResolvedValue('for-the-other-wallet')
    // harness fixes the identity key; build the second adapter with another one
    const adapter = new WebPushAdapter({
      config: WITH_KEY, identitySecretKey: new Uint8Array(32).fill(7), browser: other.browser, sdk: other.sdk, pushTargetCache: cache,
      labelToken: async () => 't', storeLabel: async () => undefined, persistIntent: async () => undefined, readIntent: async () => null,
    })
    await adapter.sync()
    expect(cache.get()).toBe('for-the-other-wallet')
  })

  it('makes none on sync when the server refused the registration', async () => {
    const { cache, h } = make({ sdk: { status: 401 } })
    await h.adapter.sync()
    expect(h.sdk.sealPushTarget).not.toHaveBeenCalled()
    expect(cache.get()).toBeUndefined()
  })

  it('drops it even when push is not configured here, and when disable is called', async () => {
    const cache = memory()
    cache.set('i', 'old-target')
    const unconfigured = make({ cache, config: null })
    await unconfigured.h.adapter.disable()
    expect(cache.get()).toBeUndefined()

    cache.set('i', 'old-target')
    await unconfigured.h.adapter.sync()
    expect(cache.get()).toBeUndefined()
  })

  it('a seal that finishes after push was turned off does not bring the target back', async () => {
    const { cache, h } = make()
    let release: (target: string) => void = () => {}
    ;(h.sdk.sealPushTarget as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise<string>((resolve) => { release = resolve }))
    const enabling = h.adapter.enable()
    await vi.waitFor(() => expect(h.sdk.sealPushTarget).toHaveBeenCalled())
    await h.adapter.disable()
    release('late-target')
    await enabling
    expect(cache.get()).toBeUndefined()
  })

  it('makes none without the server key, and none when sealing fails', async () => {
    const noKey = make({ config: CONFIG })
    await noKey.h.adapter.enable()
    expect(noKey.h.sdk.sealPushTarget).not.toHaveBeenCalled()
    expect(noKey.cache.get()).toBeUndefined()

    const failing = make()
    ;(failing.h.sdk.sealPushTarget as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'))
    await expect(failing.h.adapter.enable()).resolves.toBe(true) // push itself still works
    expect(failing.cache.get()).toBeUndefined()
  })

  it('drops it when push is turned off, or the permission is taken back', async () => {
    const off = make()
    await off.h.adapter.enable()
    await off.h.adapter.disable()
    expect(off.cache.get()).toBeUndefined()

    const revoked = make()
    await revoked.h.adapter.enable()
    ;(revoked.h.browser as { permission: () => PushPermission }).permission = () => 'denied'
    await revoked.h.adapter.sync()
    expect(revoked.cache.get()).toBeUndefined()
  })

  it('does not make one when the server refused the registration', async () => {
    const { cache, h } = make({ sdk: { status: 401 } })
    await expect(h.adapter.enable()).resolves.toBe(false)
    expect(cache.get()).toBeUndefined()
  })

  it('reads the server key from env, only as 64 hex', () => {
    const env = { VITE_KKACHI_SERVER_URL: 'https://x', VITE_KKACHI_VAPID_PUBLIC_KEY: 'k' }
    expect(readKkachiConfig({ ...env, VITE_KKACHI_SERVER_PUBKEY: SERVER_KEY.toUpperCase() })?.serverPubkey).toBe(SERVER_KEY)
    expect(readKkachiConfig({ ...env, VITE_KKACHI_SERVER_PUBKEY: 'abc' })?.serverPubkey).toBeUndefined()
    expect(readKkachiConfig(env)?.serverPubkey).toBeUndefined()
  })
})
