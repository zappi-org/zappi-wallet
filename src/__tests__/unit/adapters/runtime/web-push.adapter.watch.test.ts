import { describe, expect, it, vi } from 'vitest'
import {
  WebPushAdapter,
  type ChainWatchSpec,
  type KkachiConfig,
  type PushBrowser,
  type PushPermission,
  type PushSdk,
} from '@/adapters/runtime/web-push.adapter'
import type { PushMaterial } from 'kkachi/protocol'

const CONFIG: KkachiConfig = {
  serverUrl: 'http://localhost:8787',
  vapidPublicKey: 'BHs0jGCNGgpxizWLWwEOeR4KqPCySV_evIfY_S_VRLumHvw0xqA6aDI2A6I-MBP1GfmCo3R5XJGR9jrvuyAuWng',
  devTools: false,
}
const MATERIAL: PushMaterial = { endpoint: 'https://push.example/xyz', keys: { p256dh: 'p', auth: 'a' } }
const TARGET = 'ab'.repeat(32)

const SPEC: ChainWatchSpec = {
  kind: 'funding',
  target: TARGET,
  expiresAt: 1_900_000_000,
  stages: {
    pending: { label: 'SWAP_FUNDING_PENDING', title: 'seen', tag: 'zappi-swap' },
    confirmed: { label: 'SWAP_FUNDING_CONFIRMED', title: 'confirmed', tag: 'zappi-swap' },
  },
}

function harness(opts: { permission?: PushPermission; putStatuses?: number[]; config?: KkachiConfig | null } = {}) {
  const statuses = [...(opts.putStatuses ?? [201])]
  const subscription = {
    toJSON: () => MATERIAL,
    unsubscribe: vi.fn(),
    options: { applicationServerKey: null },
  }
  const pushManager = {
    getSubscription: vi.fn().mockResolvedValue(subscription),
    subscribe: vi.fn().mockResolvedValue(subscription),
  }
  const browser: PushBrowser = {
    isSupported: () => true,
    permission: () => opts.permission ?? 'granted',
    requestPermission: vi.fn().mockResolvedValue('granted'),
    getRegistration: vi.fn().mockResolvedValue({ pushManager } as unknown as ServiceWorkerRegistration),
    showNotification: vi.fn().mockResolvedValue(undefined),
  }
  const sdk: PushSdk = {
    subscribe: vi.fn().mockResolvedValue(new Response('{}', { status: 200 })),
    unsubscribe: vi.fn().mockResolvedValue(new Response('{}', { status: 200 })),
    parsePushMaterial: vi.fn(async (value: unknown) => value as PushMaterial),
    sealPushTarget: vi.fn(async () => 'sealed'),
    getSubscription: vi.fn().mockResolvedValue(new Response('{}', { status: 200 })),
    putWatch: vi.fn(async () => new Response('{}', { status: statuses.shift() ?? 201 })),
    putWatchOnlySubscription: vi.fn().mockResolvedValue(new Response('{}', { status: 200 })),
    deleteSubscription: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    deriveWatchSigner: vi.fn(async (_seed: Uint8Array, scope: string) => ({
      inboxPub: scope as never,
      secretKey: new Uint8Array(32),
    })),
  }
  const labelToken = vi.fn(async (_seed: Uint8Array, label: string) => `tok:${label}`)
  const storeLabel = vi.fn().mockResolvedValue(undefined)
  const adapter = new WebPushAdapter({
    config: opts.config === undefined ? CONFIG : opts.config,
    identitySecretKey: new Uint8Array(32).fill(9),
    browser,
    sdk,
    labelToken,
    storeLabel,
    persistIntent: vi.fn().mockResolvedValue(undefined),
    readIntent: vi.fn().mockResolvedValue(null),
  })
  return { adapter, sdk, storeLabel, labelToken, pushManager }
}

describe('WebPushAdapter chain watches', () => {
  it('registers per-stage tokens with the server and stores their titles for the service worker', async () => {
    const { adapter, sdk, storeLabel } = harness()
    expect(await adapter.watchChain(SPEC)).toBe(true)
    expect(storeLabel).toHaveBeenCalledWith('tok:SWAP_FUNDING_PENDING', 'seen', { tag: 'zappi-swap' })
    expect(storeLabel).toHaveBeenCalledWith('tok:SWAP_FUNDING_CONFIRMED', 'confirmed', { tag: 'zappi-swap' })
    expect(sdk.putWatch).toHaveBeenCalledWith(
      CONFIG.serverUrl,
      expect.objectContaining({ inboxPub: `watch:funding:${TARGET}` }),
      'funding',
      TARGET,
      { expiresAt: 1_900_000_000, messages: { pending: 'tok:SWAP_FUNDING_PENDING', confirmed: 'tok:SWAP_FUNDING_CONFIRMED' } },
    )
  })

  it('does nothing without permission or without a server configured', async () => {
    for (const opts of [{ permission: 'denied' as const }, { config: null }]) {
      const { adapter, sdk } = harness(opts)
      expect(await adapter.watchChain(SPEC)).toBe(false)
      expect(sdk.putWatch).not.toHaveBeenCalled()
    }
  })

  it('signs with a throwaway key per watch, never the wallet key', async () => {
    const { adapter, sdk } = harness()
    await adapter.watchChain(SPEC)
    await adapter.watchChain({ ...SPEC, kind: 'payout', target: 'cd'.repeat(32), stages: { confirmed: SPEC.stages.confirmed! } })
    const signers = (sdk.putWatch as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[1].inboxPub)
    expect(new Set(signers).size).toBe(2)
    expect(sdk.subscribe).not.toHaveBeenCalled()
    expect(sdk.putWatchOnlySubscription).not.toHaveBeenCalled()
  })

  it('creates the watch-only inbox once and retries when the server has none (409)', async () => {
    const { adapter, sdk } = harness({ putStatuses: [409, 201] })
    expect(await adapter.watchChain(SPEC)).toBe(true)
    expect(sdk.putWatchOnlySubscription).toHaveBeenCalledTimes(1)
    expect(sdk.putWatch).toHaveBeenCalledTimes(2)
    expect(sdk.subscribe).not.toHaveBeenCalled()
  })

  it('gives up after a second refusal instead of looping', async () => {
    const { adapter, sdk } = harness({ putStatuses: [409, 409] })
    expect(await adapter.watchChain(SPEC)).toBe(false)
    expect(sdk.putWatch).toHaveBeenCalledTimes(2)
  })

  it('is not watching without a browser push subscription', async () => {
    const { adapter, sdk, pushManager } = harness()
    pushManager.getSubscription.mockResolvedValue(null)
    expect(await adapter.watchChain(SPEC)).toBe(false)
    expect(sdk.putWatch).not.toHaveBeenCalled()
  })

  it('sends a reminder with its due time and no chain data', async () => {
    const { adapter, sdk } = harness()
    const nonce = 'ee'.repeat(32)
    await adapter.watchChain({
      kind: 'reminder',
      target: nonce,
      expiresAt: 1_900_000_000,
      notifyAt: 1_899_999_000,
      stages: { due: { label: 'SWAP_REMINDER', title: 'check your swap', tag: 'zappi-swap' } },
    })
    expect(sdk.putWatch).toHaveBeenCalledWith(
      CONFIG.serverUrl,
      expect.anything(),
      'reminder',
      nonce,
      { expiresAt: 1_900_000_000, notifyAt: 1_899_999_000, messages: { due: 'tok:SWAP_REMINDER' } },
    )
  })

  it('reports false when the request throws, never rejects', async () => {
    const { adapter, sdk } = harness()
    ;(sdk.putWatch as ReturnType<typeof vi.fn>).mockRejectedValue(new TypeError('Load failed'))
    await expect(adapter.watchChain(SPEC)).resolves.toBe(false)
  })

  it('unwatches by removing that watch\'s throwaway inbox, best effort', async () => {
    const { adapter, sdk } = harness()
    await adapter.unwatchChain('funding', TARGET)
    expect(sdk.deleteSubscription).toHaveBeenCalledWith(
      CONFIG.serverUrl,
      expect.objectContaining({ inboxPub: `watch:funding:${TARGET}` }),
    )
    ;(sdk.deleteSubscription as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('offline'))
    await expect(adapter.unwatchChain('funding', TARGET)).resolves.toBeUndefined()
  })
})
