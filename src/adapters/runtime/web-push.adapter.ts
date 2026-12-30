/**
 * WebPushAdapter — browser Push API + `kkachi` SDK (NIP-98) integration.
 * and the browser Push API. Registers under the wallet's real npub (senders
 * still target it until the ReceiveRequest inbox path ships; the server then
 * stores the identity pubkey — docs L12/L13). The secret never leaves the
 * device and the SDK is loaded lazily.
 */

import type { PushTargetCache } from './push-target-cache'
import { getPublicKey, nip19 } from 'nostr-tools'
import type { InboxSigner } from 'kkachi/register'
import { isAllowedRelayUrl, type PushMaterial, type WatchKind, type WatchStage } from 'kkachi/protocol'

export type PushPermission = 'unsupported' | 'default' | 'granted' | 'denied'

export const INCOMING_TAG = 'zappi-incoming'

/** IndexedDB where the adapter stores label tokens for the service worker (shared origin). */
import { PUSH_CONFIG_STORE, PUSH_DB_NAME, PUSH_STORE_NAME } from './push-db'
export { PUSH_CONFIG_STORE, PUSH_DB_NAME, PUSH_STORE_NAME }
/** Persisted dev/production registration intent — sync() re-registers from this. */
export const PUSH_INTENT_KEY = 'push-intent'

/** Gift-wrap wake-up subscription kind — the kkachi server ALLOWED_KINDS whitelist needs it. */
export const PUSH_KIND_NIP_1059 = 1059
/**
 * Label obfuscated with a per-wallet HKDF salt (kkachi labelToken): the server
 * and OS notification only ever see the token, never this plaintext. The SW
 * matches the token to PUSH_LABEL_TITLE for the background notification.
 */
export const PUSH_LABEL_ZAPPI_NIP_17 = 'ZAPPI_NIP_17'
export const PUSH_LABEL_TITLE = '새 알림'

/** Tag for chain-watch notifications; distinct so they never replace an incoming-payment one. */
export const WATCH_TAG = 'zappi-swap'

/** What to show for one stage of a chain watch (rendered by the service worker from its label map). */
export interface ChainWatchStageSpec {
  /** Label hashed into the opaque push message; the server never sees it. */
  label: string
  /** Notification title, resolved in the page's language at registration time. */
  title: string
  tag: string
}

/** Ask the push server to notify when `target` reaches a stage on chain. */
export interface ChainWatchSpec {
  kind: WatchKind
  /** 64-hex identifier: a funding target or a transaction id. */
  target: string
  /** Unix seconds. */
  expiresAt: number
  /** Reminders only: unix seconds the push is due (the target is then just a nonce). */
  notifyAt?: number
  stages: Partial<Record<WatchStage, ChainWatchStageSpec>>
}

export interface KkachiEnv {
  VITE_KKACHI_SERVER_URL?: string
  VITE_KKACHI_VAPID_PUBLIC_KEY?: string
  VITE_KKACHI_DEV_TOOLS?: string
  /** The notification server's Nostr public key (64 hex): push targets are sealed to it. */
  VITE_KKACHI_SERVER_PUBKEY?: string
  /**
   * The same key as an nprofile, which also names the relays the server listens on: where a friend's wake-up
   * is sent. Takes the place of `VITE_KKACHI_SERVER_PUBKEY`. When the server's `RELAYS` change, so must this.
   */
  VITE_KKACHI_SERVER_NPROFILE?: string
}

export interface KkachiConfig {
  serverUrl: string
  vapidPublicKey: string
  /** Without it a push target is not made, so friends cannot be given one. */
  serverPubkey?: string
  /** Relays the server listens on, from the nprofile; without any, friends are not woken. */
  triggerRelays?: string[]
  /** Show the push diagnostics section (relay/register/self-1059) in Settings. */
  devTools: boolean
}

const MAX_TRIGGER_RELAYS = 5

/** The server's key, and the relays that came with it when it was given as an nprofile. */
function readServerIdentity(env: KkachiEnv): { pubkey: string; relays: string[] } | null {
  const nprofile = env.VITE_KKACHI_SERVER_NPROFILE?.trim()
  if (nprofile) {
    try {
      const decoded = nip19.decode(nprofile)
      if (decoded.type === 'nprofile' && /^[0-9a-f]{64}$/.test(decoded.data.pubkey)) {
        // Only public wss relays: an nprofile is a build setting, but it is still not a place to write to anything.
        const relays = (decoded.data.relays ?? []).filter((r) => r.startsWith('wss://') && isAllowedRelayUrl(r))
        return { pubkey: decoded.data.pubkey, relays: relays.slice(0, MAX_TRIGGER_RELAYS) }
      }
    } catch {
      // A malformed nprofile is treated as none: the key setting below still applies.
    }
  }
  const pubkey = env.VITE_KKACHI_SERVER_PUBKEY?.trim().toLowerCase()
  return pubkey && /^[0-9a-f]{64}$/.test(pubkey) ? { pubkey, relays: [] } : null
}

export function readKkachiConfig(
  env: KkachiEnv = import.meta.env as unknown as KkachiEnv,
): KkachiConfig | null {
  const serverUrl = env.VITE_KKACHI_SERVER_URL?.trim()
  const vapidPublicKey = env.VITE_KKACHI_VAPID_PUBLIC_KEY?.trim()
  if (!serverUrl || !vapidPublicKey) return null
  const devTools = env.VITE_KKACHI_DEV_TOOLS
  const server = readServerIdentity(env)
  return {
    serverUrl,
    vapidPublicKey,
    ...(server ? { serverPubkey: server.pubkey } : {}),
    ...(server && server.relays.length > 0 ? { triggerRelays: server.relays } : {}),
    devTools: devTools === '1' || devTools === 'true',
  }
}

/** The subset of the browser Push/Notification APIs the adapter needs. */
export interface PushBrowser {
  isSupported(): boolean
  permission(): PushPermission
  requestPermission(): Promise<PushPermission>
  getRegistration(): Promise<ServiceWorkerRegistration | null>
  showNotification(title: string, options: NotificationOptions): Promise<void>
}

/** kkachi 0.1.0 subscription options — kind whitelist + obfuscated label message. */
/** Outcome of turning push on; anything but 'ok' leaves push fully off. */
export type EnableResult =
  | 'ok'
  | 'unsupported'
  | 'denied'
  | 'no-service-worker'
  | 'subscribe-failed'
  | 'server-rejected'

export interface PushSubscribeOptions {
  relays?: string[]
  message?: string
  kinds?: number[]
}

/**
 * Dev/test knobs for the subscription label message. Defaults are the
 * production path: obfuscate with a per-seed HKDF token and store it so the
 * SW deobfuscates to the label title.
 */
export interface PushDevOptions {
  /** Label text — verbatim payload in plaintext mode, else the obfuscated label. */
  label?: string
  /** False registers the label verbatim; true sends only its HKDF-salted token. */
  obfuscate?: boolean
  /**
   * True persists token→title so the SW resolves the label. False registers
   * token→null (overwrite via upsert — same deterministic token), so the SW
   * shows the payload verbatim. No delete needed: the null title overwrites
   * any resolution left by an earlier mode-2 registration.
   */
  store?: boolean
  /**
   * Display title when resolved (mode 2): stored in the local record only —
   * never sent to the server. The SW shows it on matching pushes.
   */
  title?: string
}

/** The subset of the kkachi SDK the adapter needs. */
export interface PushSdk {
  subscribe(
    baseUrl: string,
    signer: InboxSigner,
    push: PushMaterial,
    opts?: PushSubscribeOptions,
  ): Promise<Response>
  unsubscribe(baseUrl: string, signer: InboxSigner): Promise<Response>
  /** Returns the validated material, or null when the payload is malformed. */
  parsePushMaterial(value: unknown): Promise<PushMaterial | null>
  /** The subscription sealed to the notification server, safe to hand to a friend. */
  sealPushTarget(serverPubkey: string, push: PushMaterial): Promise<string>
  /** Server-side subscription read-back (dev diagnostics). */
  getSubscription(baseUrl: string, signer: InboxSigner): Promise<Response>
  /** A throwaway inbox that only owns watches (the server never polls relays for it). */
  putWatchOnlySubscription(baseUrl: string, signer: InboxSigner, push: PushMaterial): Promise<Response>
  /** Removes the throwaway inbox and every watch it owns. */
  deleteSubscription(baseUrl: string, signer: InboxSigner): Promise<Response>
  putWatch(
    baseUrl: string,
    signer: InboxSigner,
    kind: WatchKind,
    target: string,
    req: { expiresAt: number; notifyAt?: number; messages: Partial<Record<WatchStage, string>> },
  ): Promise<Response>
  /** Throwaway signer for one watch: derived from the wallet seed, unrelated to the npub. */
  deriveWatchSigner(seed: Uint8Array, scope: string): Promise<InboxSigner>
}

export interface WebPushAdapterDeps {
  /** null = push not configured (feature-gated off). */
  config: KkachiConfig | null
  /** Wallet nostr secret key — the NIP-98 signer is its real npub. */
  identitySecretKey: Uint8Array
  browser?: PushBrowser
  sdk?: PushSdk
  /** kkachi labelToken — per-seed HKDF salt → hashLabel(label). */
  labelToken?: (seed: Uint8Array, label: string) => Promise<string>
  /** Persist (title) or remove (null) the label resolution for a token. */
  storeLabel?: (token: string, title: string | null, extra?: { tag?: string }) => Promise<void>
  /** Persist the registration intent (label/mode) so background sync() honors it. */
  persistIntent?: (opts: PushDevOptions | null) => Promise<void>
  /** Read the persisted intent; null = production defaults. */
  readIntent?: () => Promise<PushDevOptions | null>
  /** Where the sealed push target for my card is kept; without it none is made. */
  pushTargetCache?: PushTargetCache
}

function createBrowserPush(): PushBrowser {
  const hasNotification = typeof Notification !== 'undefined'
  return {
    isSupported: () => hasNotification && typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
    permission: () => (hasNotification ? (Notification.permission as PushPermission) : 'unsupported'),
    requestPermission: async () =>
      hasNotification ? ((await Notification.requestPermission()) as PushPermission) : 'unsupported',
    getRegistration: async () => {
      if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
      return (await navigator.serviceWorker.getRegistration()) ?? null
    },
    showNotification: async (title, options) => {
      const registration = await navigator.serviceWorker.getRegistration()
      if (registration) {
        await registration.showNotification(title, options)
        return
      }
      // Dev server has no active worker — page-level fallback so the settings
      // test button still proves permission + payload. Not available on iOS.
      if (hasNotification) new Notification(title, options)
    },
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function createSdk(): PushSdk {
  return {
    async subscribe(baseUrl, signer, push, opts) {
      const { subscribe } = await import('kkachi/register')
      return subscribe(baseUrl, signer, push, opts)
    },
    async unsubscribe(baseUrl, signer) {
      const { unsubscribe } = await import('kkachi/register')
      return unsubscribe(baseUrl, signer)
    },
    async parsePushMaterial(value) {
      const { isPushMaterial } = await import('kkachi/protocol')
      return isPushMaterial(value) ? value : null
    },
    async sealPushTarget(serverPubkey, push) {
      const { sealPushTarget } = await import('kkachi/push-target')
      return sealPushTarget(serverPubkey, push)
    },
    async getSubscription(baseUrl, signer) {
      const { getSubscription } = await import('kkachi/register')
      return getSubscription(baseUrl, signer)
    },
    async putWatchOnlySubscription(baseUrl, signer, push) {
      const { putSubscription } = await import('kkachi/register')
      return putSubscription(baseUrl, signer, push, { watchOnly: true, kinds: [PUSH_KIND_NIP_1059] })
    },
    async deleteSubscription(baseUrl, signer) {
      const { deleteSubscription } = await import('kkachi/register')
      return deleteSubscription(baseUrl, signer)
    },
    async putWatch(baseUrl, signer, kind, target, req) {
      const { putWatch } = await import('kkachi/register')
      return putWatch(baseUrl, signer, kind, target, req)
    },
    async deriveWatchSigner(seed, scope) {
      const { createInboxSigner } = await import('kkachi/register')
      return createInboxSigner(seed, scope)
    },
  }
}

function watchScope(kind: WatchKind, target: string): string {
  return `watch:${kind}:${target}`
}

/** The SDK only needs the `{ inboxPub, secretKey }` shape, so no library change is required. */
function createIdentitySigner(secretKey: Uint8Array): InboxSigner {
  return { inboxPub: getPublicKey(secretKey) as InboxSigner['inboxPub'], secretKey }
}

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** An existing push subscription is bound to the VAPID key it was created with. */
function matchesVapidKey(subscription: PushSubscription, vapidPublicKey: string): boolean {
  const key = subscription.options?.applicationServerKey
  return Boolean(key) && uint8ArrayToBase64Url(new Uint8Array(key as ArrayBuffer)) === vapidPublicKey
}

/** base64url (VAPID public key) → bytes for `applicationServerKey`. */
export function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(normalized)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function defaultLabelToken(seed: Uint8Array, label: string): Promise<string> {
  const { labelToken } = await import('kkachi/inbox-key')
  return labelToken(seed, label)
}

function createPushStores(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(PUSH_STORE_NAME)) db.createObjectStore(PUSH_STORE_NAME, { keyPath: 'token' })
  if (!db.objectStoreNames.contains(PUSH_CONFIG_STORE)) db.createObjectStore(PUSH_CONFIG_STORE, { keyPath: 'key' })
}

/**
 * Page/SW share the same-origin storage; the SW reads a single record on push
 * events. Version-free open (NO versionchange — never blocked/aborted by other
 * connections). The record is keyed by the message itself (keyPath 'token'; a
 * v3-remnant 'key' store is degraded-raw by design). A put to the same message
 * overwrites in place — last-writer-wins, no deletes.
 */
async function defaultStoreLabel(
  token: string,
  title: string | null,
  extra: { tag?: string } = {},
): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(PUSH_DB_NAME)
    request.onupgradeneeded = () => createPushStores(request.result)
    request.onsuccess = () => {
      const db = request.result
      const store = db.transaction(PUSH_STORE_NAME, 'readwrite').objectStore(PUSH_STORE_NAME)
      const op = store.put({ token, title, ...(extra.tag ? { tag: extra.tag } : {}) })
      op.onsuccess = () => resolve()
      op.onerror = () => reject(op.error)
    }
    request.onerror = () => reject(request.error)
  })
}

/** Persist (or clear with null) the registration intent in the shared IDB. */
async function defaultPersistIntent(opts: PushDevOptions | null): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(PUSH_DB_NAME)
    request.onupgradeneeded = () => createPushStores(request.result)
    request.onsuccess = () => {
      const store = request.result.transaction(PUSH_CONFIG_STORE, 'readwrite').objectStore(PUSH_CONFIG_STORE)
      const op = opts === null ? store.delete(PUSH_INTENT_KEY) : store.put({ key: PUSH_INTENT_KEY, ...opts })
      op.onsuccess = () => resolve()
      op.onerror = () => reject(op.error)
    }
    request.onerror = () => reject(request.error)
  })
}

/** Read the persisted intent; null when unset (production defaults apply). */
async function defaultReadIntent(): Promise<PushDevOptions | null> {
  if (typeof indexedDB === 'undefined') return null
  return new Promise((resolve) => {
    const request = indexedDB.open(PUSH_DB_NAME)
    request.onupgradeneeded = () => createPushStores(request.result)
    request.onsuccess = () => {
      const get = request.result.transaction(PUSH_CONFIG_STORE, 'readonly').objectStore(PUSH_CONFIG_STORE).get(PUSH_INTENT_KEY)
      get.onsuccess = () => {
        const entry = get.result as { label?: unknown; obfuscate?: unknown; store?: unknown; title?: unknown } | undefined
        if (!entry) return resolve(null)
        const intent: PushDevOptions = {}
        if (typeof entry.label === 'string') intent.label = entry.label
        if (typeof entry.obfuscate === 'boolean') intent.obfuscate = entry.obfuscate
        if (typeof entry.store === 'boolean') intent.store = entry.store
        if (typeof entry.title === 'string') intent.title = entry.title
        resolve(intent)
      }
      get.onerror = () => resolve(null)
    }
    request.onerror = () => resolve(null)
  })
}

export class WebPushAdapter {
  private readonly config: KkachiConfig | null
  private readonly signer: InboxSigner
  private readonly identitySecretKey: Uint8Array
  private readonly browser: PushBrowser
  private readonly sdk: PushSdk
  private readonly labelToken: (seed: Uint8Array, label: string) => Promise<string>
  private readonly storeLabel: (token: string, title: string | null, extra?: { tag?: string }) => Promise<void>
  private readonly persistIntent: (opts: PushDevOptions | null) => Promise<void>
  private readonly readIntent: () => Promise<PushDevOptions | null>
  private readonly pushTargetCache: PushTargetCache | null
  /** Raised when the target is dropped, so a seal that was already running does not bring it back. */
  private pushTargetGeneration = 0
  /** Last registered message (this session) — dev readout keys on it. */
  private lastMessage: string | null = null

  constructor(deps: WebPushAdapterDeps) {
    this.config = deps.config
    this.identitySecretKey = deps.identitySecretKey
    this.signer = createIdentitySigner(deps.identitySecretKey)
    this.browser = deps.browser ?? createBrowserPush()
    this.sdk = deps.sdk ?? createSdk()
    this.labelToken = deps.labelToken ?? defaultLabelToken
    this.storeLabel = deps.storeLabel ?? defaultStoreLabel
    this.persistIntent = deps.persistIntent ?? defaultPersistIntent
    this.readIntent = deps.readIntent ?? defaultReadIntent
    this.pushTargetCache = deps.pushTargetCache ?? null
  }

  get supported(): boolean {
    return this.config !== null && this.browser.isSupported()
  }

  permission(): PushPermission {
    return this.supported ? this.browser.permission() : 'unsupported'
  }

  async enable(relays?: string[], opts?: PushDevOptions): Promise<boolean> {
    return (await this.enableDetailed(relays, opts)) === 'ok'
  }

  /**
   * Like enable(), but says WHY it failed so the UI can tell a blocked
   * permission apart from a registration problem. A failed registration is
   * rolled back (browser + server) so a half-enabled state — pushes arriving
   * while the setting reads "off" — cannot linger.
   */
  async enableDetailed(relays?: string[], opts?: PushDevOptions): Promise<EnableResult> {
    if (!this.supported) return 'unsupported'
    if ((await this.browser.requestPermission()) !== 'granted') return 'denied'
    // Dev 등록은 명시적 opts를 의도로 영속화 — 이후 sync()가 같은 모드를 재등록.
    if (opts !== undefined) await this.persistIntent(opts)
    const result = await this.register(relays, opts)
    if (result !== 'ok') {
      console.warn(`[push] enable failed: ${result}`)
      await this.disable().catch(() => undefined)
    } else {
      await this.refreshPushTarget()
    }
    return result
  }

  async sync(relays?: string[]): Promise<void> {
    if (!this.supported || this.browser.permission() !== 'granted') {
      // Push is not configured here any more, or the permission was taken back: friends must stop
      // being offered a way to wake me.
      this.dropPushTarget()
      return
    }
    // Activate마다 재등록할 때는 영속된 의도(dev 모드)를 따르고, 없으면 프로덕션 기본값.
    const intent = await this.readIntent()
    // A server that refused the registration will not wake the device, so no target is made for it.
    if ((await this.register(relays, intent ?? {})) === 'ok') await this.refreshPushTarget()
  }

  async disable(): Promise<void> {
    this.dropPushTarget() // even when push is not configured: an old target must not stay on my card
    if (!this.supported) return
    const registration = await this.browser.getRegistration()
    const subscription = await registration?.pushManager?.getSubscription()
    if (subscription) await subscription.unsubscribe()
    if (this.config) await this.sdk.unsubscribe(this.config.serverUrl, this.signer)
  }

  async notifyIncoming(summary: string): Promise<void> {
    if (this.permission() !== 'granted') return
    await this.browser.showNotification(summary, {
      tag: INCOMING_TAG,
      body: summary,
      data: { url: '/' },
    })
  }

  /**
   * Ask the server to push when a chain target reaches a stage (or a reminder
   * falls due), even with the app closed. Each watch is owned by its own
   * throwaway key derived from the wallet seed, so the server never sees the
   * wallet's npub for it and cannot link two watches to each other. Needs
   * permission and an existing push subscription (the endpoint comes from the
   * browser). Never throws; false means "not watching".
   */
  async watchChain(spec: ChainWatchSpec): Promise<boolean> {
    const config = this.config
    if (!config || !this.supported || this.browser.permission() !== 'granted') return false
    try {
      const push = await this.currentPushMaterial()
      if (!push) return false
      const signer = await this.sdk.deriveWatchSigner(this.identitySecretKey, watchScope(spec.kind, spec.target))
      const messages: Partial<Record<WatchStage, string>> = {}
      for (const [stage, detail] of Object.entries(spec.stages) as [WatchStage, ChainWatchStageSpec][]) {
        // Same per-seed HKDF salting as the subscription message; the SW maps
        // the token back to this title (and tag) from its label store.
        const token = await this.labelToken(this.identitySecretKey, detail.label)
        await this.storeLabel(token, detail.title, { tag: detail.tag })
        messages[stage] = token
      }
      const req = {
        expiresAt: spec.expiresAt,
        ...(spec.notifyAt !== undefined ? { notifyAt: spec.notifyAt } : {}),
        messages,
      }
      const put = () => this.sdk.putWatch(config.serverUrl, signer, spec.kind, spec.target, req)
      let response = await put()
      if (response.status === 409) {
        // No inbox for this throwaway key yet (or the server lost it): create it, retry once.
        const sub = await this.sdk.putWatchOnlySubscription(config.serverUrl, signer, push)
        if (!sub.ok) return false
        response = await put()
      }
      return response.ok
    } catch (error) {
      console.warn('[push] watch failed:', error)
      return false
    }
  }

  /** Stop watching (best effort; the server also drops it on completion or expiry). */
  async unwatchChain(kind: WatchKind, target: string): Promise<void> {
    if (!this.config || !this.supported) return
    try {
      const signer = await this.sdk.deriveWatchSigner(this.identitySecretKey, watchScope(kind, target))
      await this.sdk.deleteSubscription(this.config.serverUrl, signer)
    } catch (error) {
      console.warn('[push] unwatch failed:', error)
    }
  }

  /**
   * Keep the sealed push target in step with the browser's subscription: made when there is a
   * subscription and none sealed for it, reused while it stays the same, dropped when it goes.
   */
  private async refreshPushTarget(): Promise<void> {
    const cache = this.pushTargetCache
    if (!cache) return
    const serverPubkey = this.config?.serverPubkey
    if (!serverPubkey) return cache.clear() // no server key (a build without it): nothing to offer
    const generation = this.pushTargetGeneration
    let push: PushMaterial | null
    let identity: string
    try {
      push = await this.currentPushMaterial()
      // The target is for this server, this wallet and this subscription; any of them changing means a new one.
      identity = push
        ? await sha256Hex(`${serverPubkey}\n${getPublicKey(this.identitySecretKey)}\n${push.endpoint}\n${push.keys.p256dh}\n${push.keys.auth}`)
        : ''
    } catch (error) {
      console.warn('[push] push target lookup failed:', error)
      return // a one-off failure must not cost every friend two card sends
    }
    if (!push) return cache.clear()
    if (cache.getFor(identity)) return
    try {
      const target = await this.sdk.sealPushTarget(serverPubkey, push)
      // Push was turned off while this was sealing: the target would be for a subscription that is gone.
      if (generation === this.pushTargetGeneration) cache.set(identity, target)
    } catch (error) {
      console.warn('[push] push target failed:', error)
      cache.clear() // the one held is for another subscription
    }
  }

  private dropPushTarget(): void {
    this.pushTargetGeneration++
    this.pushTargetCache?.clear()
  }

  private async currentPushMaterial(): Promise<PushMaterial | null> {
    const registration = await this.browser.getRegistration()
    const subscription = await registration?.pushManager?.getSubscription()
    return subscription ? this.sdk.parsePushMaterial(subscription.toJSON()) : null
  }

  /** Dev diagnostics — what the server has registered for this signer. */
  async serverSubscription(): Promise<unknown> {
    if (!this.config) return null
    const response = await this.sdk.getSubscription(this.config.serverUrl, this.signer)
    if (!response.ok) return { error: `HTTP ${response.status}` }
    try {
      return (await response.json()) as unknown
    } catch {
      return { error: 'non-JSON response' }
    }
  }

  /** Dev diagnostics — the SW-visible label record for the last registered message. */
  async localLabelMap(): Promise<unknown> {
    if (typeof indexedDB === 'undefined') return { error: 'no indexedDB in page' }
    const message = this.lastMessage
    if (!message) return { note: '이번 세션에 등록한 메시지가 없음 — 등록 후 조회' }
    return new Promise((resolve) => {
      const request = indexedDB.open(PUSH_DB_NAME)
      request.onupgradeneeded = () => createPushStores(request.result)
      request.onsuccess = () => {
        const store = request.result.transaction(PUSH_STORE_NAME, 'readonly').objectStore(PUSH_STORE_NAME)
        const get = store.get(message)
        get.onsuccess = () => resolve(get.result ? [get.result] : [])
        get.onerror = () => resolve({ error: 'get failed' })
      }
      request.onerror = () => resolve({ error: 'open failed' })
    })
  }

  /** Returns false when anything short of a server-accepted registration happened. */
  private async register(relays?: string[], opts: PushDevOptions = {}): Promise<EnableResult> {
    if (!this.config) return 'unsupported'
    const registration = await this.browser.getRegistration()
    if (!registration?.pushManager) {
      console.warn(
        '[push] no active service worker — push can only register in a built PWA (dev server serves a self-destroying SW)',
      )
      return 'no-service-worker'
    }
    let subscription = await registration.pushManager.getSubscription()
    // A subscription created with a previous VAPID key cannot be reused: pushes
    // signed with the new key are rejected by the push service.
    if (subscription && !matchesVapidKey(subscription, this.config.vapidPublicKey)) {
      console.warn('[push] existing subscription uses a different VAPID key — resubscribing')
      await subscription.unsubscribe()
      subscription = null
    }
    if (!subscription) {
      try {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(this.config.vapidPublicKey) as BufferSource,
        })
      } catch (error) {
        console.warn('[push] pushManager.subscribe failed:', error)
        return 'subscribe-failed'
      }
    }
    const push = await this.sdk.parsePushMaterial(subscription.toJSON())
    if (!push) return 'subscribe-failed'
    // Per-seed HKDF-salted label token (or the label verbatim in plaintext
    // mode), registered as the opaque push message. Stored for the SW only when
    // deobfuscation is wanted — otherwise the SW shows the payload as-is.
    const label = opts.label ?? PUSH_LABEL_ZAPPI_NIP_17
    const obfuscate = opts.obfuscate ?? true
    const message = obfuscate ? await this.labelToken(this.signer.secretKey, label) : label
    this.lastMessage = message
    // 단일 레코드: 같은 메시지 키로 put — mode 2는 사용자 타이틀, mode 1/평문은
    // null (last-writer-wins, 이력 없음). 앱 재실행 sync()도 영속된 intent로
    // 같은 put을 반복하므로 모드/타이틀이 항상 유지된다.
    const resolveTitle =
      obfuscate && (opts.store ?? true) ? (opts.title?.trim() || PUSH_LABEL_TITLE) : null
    await this.storeLabel(message, resolveTitle)
    try {
      const response = await this.sdk.subscribe(this.config.serverUrl, this.signer, push, {
        relays,
        kinds: [PUSH_KIND_NIP_1059],
        message,
      })
      if (!response.ok) console.warn(`[push] register failed: ${response.status}`)
      return response.ok ? 'ok' : 'server-rejected'
    } catch (error) {
      console.warn('[push] register error:', error)
      return 'server-rejected'
    }
  }
}
