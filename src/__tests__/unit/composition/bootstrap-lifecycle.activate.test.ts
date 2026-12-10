/** createLifecycle().activate(): storage-init tagging and activation memoization. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Dexie from 'dexie'
import { createLifecycle } from '@/composition/bootstrap-lifecycle'
import { isStorageInitFailure } from '@/utils/classify-storage-error'
import { useAppStore } from '@/store'
import { STORAGE_KEYS } from '@/core/constants'

const runtime = vi.hoisted(() => ({
  getCashuRuntimeManager: vi.fn(),
  resumeCashuSubscriptions: vi.fn(),
  enableCashuWatchers: vi.fn(),
  pauseCashuSubscriptions: vi.fn(),
  recheckCashuPendingMintQuotes: vi.fn(),
}))
const observers = vi.hoisted(() => ({
  injectDependencies: vi.fn(),
  connectMintQuoteObserver: vi.fn(),
  connectSendTokenObserver: vi.fn(),
  connectTransferSdkBridge: vi.fn(),
  connectCocoEventBridge: vi.fn(),
}))
vi.mock('@/modules/cashu/cashu-runtime', () => runtime)
vi.mock('@/modules/cashu/internal/cashu-recovery', () => ({
  cleanAndRecoverStaleMintOps: vi.fn().mockResolvedValue(undefined),
  sweepStalePreparedOps: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/adapters/telemetry/net-counters', () => ({
  startNetCounterFlusher: vi.fn(() => vi.fn()),
  flushNetCounters: vi.fn(),
}))
vi.mock('@/composition/exchange-rate', () => ({ exchangeRateService: { refreshIfStale: vi.fn().mockResolvedValue(undefined) } }))
vi.mock('@/composition/mint-quote-observer', () => ({
  injectDependencies: observers.injectDependencies,
  connectMintQuoteObserver: observers.connectMintQuoteObserver,
}))
vi.mock('@/composition/send-token-observer', () => ({ connectSendTokenObserver: observers.connectSendTokenObserver }))
vi.mock('@/composition/transfer-sdk-bridge', () => ({ connectTransferSdkBridge: observers.connectTransferSdkBridge }))
vi.mock('@/composition/coco-event-bridge', () => ({ connectCocoEventBridge: observers.connectCocoEventBridge }))

function harness() {
  const watcher = { start: vi.fn().mockResolvedValue(undefined), stop: vi.fn(), waitForIdle: vi.fn().mockResolvedValue(undefined) }
  const incoming = { start: vi.fn(), stop: vi.fn() }
  const transfers = {
    stopPolling: vi.fn(), stopStuckSweep: vi.fn(), startPolling: vi.fn(), startStuckSweep: vi.fn(),
    recoverTransfers: vi.fn().mockResolvedValue(undefined), ensureSweepScheduled: vi.fn(),
  }
  const gateway = { disconnect: vi.fn().mockResolvedValue(undefined), connect: vi.fn().mockResolvedValue(undefined) }
  const stopOnchain = vi.fn()
  const onchainReceive = { start: vi.fn(() => stopOnchain), sync: vi.fn().mockResolvedValue(0) }
  const lifecycle = createLifecycle({
    nostrPrivateKeyHex: '1'.repeat(64),
    killSwitches: {},
    eventBus: { on: vi.fn(() => vi.fn()) },
    operationMap: {},
    txRepo: {},
    incomingReviewQueue: { listAll: vi.fn().mockResolvedValue([]) },
    getNpubcashWatcher: () => watcher,
    getNostrIncomingWatcher: () => incoming,
    getReclaim: () => ({}),
    getOnchainReceive: () => onchainReceive,
    getMintHealth: () => ({ checkAllMints: vi.fn() }),
    transferLifecycle: transfers,
    nostrGateway: gateway,
  } as unknown as Parameters<typeof createLifecycle>[0])
  return { lifecycle, onchainReceive, stopOnchain }
}

describe('lifecycle activate()', () => {
  beforeEach(() => {
    runtime.getCashuRuntimeManager.mockReset().mockResolvedValue({})
    runtime.enableCashuWatchers.mockReset().mockResolvedValue(undefined)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('manager rejection -> tagged storage-init failure with the original as cause', async () => {
    const original = Object.assign(new Error('closed'), { name: 'DatabaseClosedError' })
    runtime.getCashuRuntimeManager.mockRejectedValueOnce(original)
    const err = await harness().lifecycle.activate().catch((e) => e)
    expect(isStorageInitFailure(err)).toBe(true)
    expect(err.cause).toBe(original)
  })

  it('a later step rejecting is NOT tagged', async () => {
    const boom = new Error('watchers failed')
    runtime.enableCashuWatchers.mockRejectedValueOnce(boom)
    const err = await harness().lifecycle.activate().catch((e) => e)
    expect(err).toBe(boom)
    expect(isStorageInitFailure(err)).toBe(false)
  })

  it('concurrent calls share one promise and attach observers once', async () => {
    let release!: (m: object) => void
    runtime.getCashuRuntimeManager.mockImplementationOnce(() => new Promise((r) => { release = r }))
    const { lifecycle } = harness()
    const a = lifecycle.activate()
    const b = lifecycle.activate()
    expect(b).toBe(a)
    release({})
    await a
    expect(runtime.getCashuRuntimeManager).toHaveBeenCalledTimes(1)
    expect(observers.connectMintQuoteObserver).toHaveBeenCalledTimes(1)
    expect(observers.connectSendTokenObserver).toHaveBeenCalledTimes(1)
    expect(observers.connectTransferSdkBridge).toHaveBeenCalledTimes(1)
    expect(observers.connectCocoEventBridge).toHaveBeenCalledTimes(1)
  })

  it('after success a second call returns the memoized promise without re-attaching', async () => {
    const { lifecycle } = harness()
    const a = lifecycle.activate()
    await a
    expect(lifecycle.activate()).toBe(a)
    await a
    expect(runtime.getCashuRuntimeManager).toHaveBeenCalledTimes(1)
    expect(observers.connectCocoEventBridge).toHaveBeenCalledTimes(1)
  })

  it('after a rejection a later call runs again (memo cleared)', async () => {
    runtime.getCashuRuntimeManager.mockRejectedValueOnce(new Error('first'))
    const { lifecycle } = harness()
    const first = lifecycle.activate()
    await expect(first).rejects.toBeDefined()
    const second = lifecycle.activate()
    expect(second).not.toBe(first)
    await second
    expect(runtime.getCashuRuntimeManager).toHaveBeenCalledTimes(2)
    expect(observers.connectCocoEventBridge).toHaveBeenCalledTimes(1)
  })

  describe('onchain receive', () => {
    it('starts once after the observers are attached and before the watchers are enabled', async () => {
      const { lifecycle, onchainReceive } = harness()

      await lifecycle.activate()

      expect(onchainReceive.start).toHaveBeenCalledTimes(1)
      const startedAt = onchainReceive.start.mock.invocationCallOrder[0]
      expect(observers.connectCocoEventBridge.mock.invocationCallOrder[0]).toBeLessThan(startedAt)
      expect(startedAt).toBeLessThan(runtime.enableCashuWatchers.mock.invocationCallOrder[0])
    })

    it('does not start twice when activate is called again or retried on the same manager', async () => {
      const manager = {}
      runtime.getCashuRuntimeManager.mockResolvedValue(manager)
      runtime.enableCashuWatchers.mockRejectedValueOnce(new Dexie.DatabaseClosedError()).mockResolvedValue(undefined)
      const { lifecycle, onchainReceive } = harness()

      await lifecycle.activate().catch(() => {})
      await lifecycle.activate()
      await lifecycle.activate()

      expect(onchainReceive.start).toHaveBeenCalledTimes(1)
    })

    it('dispose calls the stop function once', async () => {
      const { lifecycle, stopOnchain } = harness()
      await lifecycle.activate()

      await lifecycle.dispose()
      await lifecycle.dispose()

      expect(stopOnchain).toHaveBeenCalledTimes(1)
    })

    it('dispose without activation does not throw and does not start', async () => {
      const { lifecycle, onchainReceive } = harness()
      await expect(lifecycle.dispose()).resolves.toBeUndefined()
      expect(onchainReceive.start).not.toHaveBeenCalled()
    })

    it('never starts when disposed while the runtime lookup is outstanding', async () => {
      let finish!: () => void
      runtime.getCashuRuntimeManager.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({}) }))
      const { lifecycle, onchainReceive } = harness()
      const activation = lifecycle.activate()

      await lifecycle.dispose()
      finish()
      await activation

      expect(onchainReceive.start).not.toHaveBeenCalled()
    })
  })

  describe('onchain backfill (sync per configured mint)', () => {
    const MINTS = ['https://a.test', 'https://b.test', 'https://c.test']
    const original = useAppStore.getState().settings.mints
    const tick = () => new Promise((r) => setTimeout(r, 0))
    const deferred = () => {
      let resolve!: (n: number) => void
      const promise = new Promise<number>((r) => { resolve = r })
      return { promise, resolve }
    }
    /** Pretend the app was last alive `ms` ago (null = no record, which counts as a long absence). */
    const awayFor = (ms: number | null) => {
      if (ms === null) localStorage.removeItem(STORAGE_KEYS.LAST_ALIVE)
      else localStorage.setItem(STORAGE_KEYS.LAST_ALIVE, String(Date.now() - ms))
    }
    const LONG = 6 * 60 * 1000
    const SHORT = 4 * 60 * 1000
    const syncedUrls = (h: ReturnType<typeof harness>) => h.onchainReceive.sync.mock.calls.map((c) => c[0])

    beforeEach(() => {
      useAppStore.setState((s) => ({ settings: { ...s.settings, mints: [...MINTS] } }))
    })
    afterEach(() => {
      useAppStore.setState((s) => ({ settings: { ...s.settings, mints: original } }))
    })

    it('activate syncs each mint after the watchers are enabled, one mint at a time', async () => {
      const h = harness()
      const first = deferred()
      h.onchainReceive.sync.mockReturnValueOnce(first.promise)

      await h.lifecycle.activate()
      await tick()

      expect(syncedUrls(h)).toEqual([MINTS[0]])
      expect(h.onchainReceive.sync.mock.invocationCallOrder[0])
        .toBeGreaterThan(runtime.enableCashuWatchers.mock.invocationCallOrder[0])
      first.resolve(0)
      await tick()
      expect(syncedUrls(h)).toEqual(MINTS)
    })

    it('activate resolves while a sync is still pending', async () => {
      const h = harness()
      h.onchainReceive.sync.mockReturnValue(new Promise(() => {}))
      await expect(h.lifecycle.activate()).resolves.toBeUndefined()
    })

    it('one mint failing is warned and the others are still synced', async () => {
      const h = harness()
      const boom = new Error('no onchain')
      h.onchainReceive.sync.mockRejectedValueOnce(boom)

      await expect(h.lifecycle.activate()).resolves.toBeUndefined()
      await tick()

      expect(syncedUrls(h)).toEqual(MINTS)
      expect(console.warn).toHaveBeenCalledWith('[Onchain] sync failed', MINTS[0], boom)
    })

    it('onResume after a long absence (> 5 min) syncs every mint again', async () => {
      const h = harness()
      await h.lifecycle.activate()
      await tick()
      h.onchainReceive.sync.mockClear()

      awayFor(LONG)
      await h.lifecycle.onResume()
      await tick()

      expect(syncedUrls(h)).toEqual(MINTS)
      expect(runtime.enableCashuWatchers.mock.invocationCallOrder.at(-1))
        .toBeLessThan(h.onchainReceive.sync.mock.invocationCallOrder[0])
    })

    it.each<[string, number | null, boolean]>([
      ['a short absence (4 min)', SHORT, false],
      ['a long absence (6 min)', LONG, true],
      ['no alive record', null, true],
    ])('onResume after %s syncs: %s', async (_name, away, expected) => {
      const h = harness()
      await h.lifecycle.activate()
      await tick()
      h.onchainReceive.sync.mockClear()

      awayFor(away)
      await h.lifecycle.onResume()
      await tick()

      expect(h.onchainReceive.sync).toHaveBeenCalledTimes(expected ? MINTS.length : 0)
    })

    it('activate always syncs, whatever the last alive time was', async () => {
      awayFor(1_000)
      const h = harness()
      await h.lifecycle.activate()
      await tick()
      expect(syncedUrls(h)).toEqual(MINTS)
    })

    it.each(['paused', 'disposed'] as const)('onResume does not sync when %s during the resume', async (how) => {
      const h = harness()
      let finish!: () => void
      runtime.resumeCashuSubscriptions.mockImplementationOnce(() => new Promise<void>((r) => { finish = r }))
      awayFor(LONG)
      const resume = h.lifecycle.onResume()
      await (how === 'paused' ? h.lifecycle.onPause() : h.lifecycle.dispose())
      finish()
      await resume
      await tick()
      expect(h.onchainReceive.sync).not.toHaveBeenCalled()
    })

    it('onPause and dispose never trigger a sync', async () => {
      const h = harness()
      await h.lifecycle.activate()
      await tick()
      h.onchainReceive.sync.mockClear()
      await h.lifecycle.onPause()
      await h.lifecycle.dispose()
      await tick()
      expect(h.onchainReceive.sync).not.toHaveBeenCalled()
    })

    it('overlapping triggers share one run (single-flight): no doubled sync calls', async () => {
      const h = harness()
      const first = deferred()
      h.onchainReceive.sync.mockReturnValueOnce(first.promise)
      await h.lifecycle.activate()
      await tick()

      awayFor(LONG)
      await h.lifecycle.onResume()
      await tick()
      expect(syncedUrls(h)).toEqual([MINTS[0]])

      first.resolve(0)
      await tick()
      expect(syncedUrls(h)).toEqual(MINTS)
    })

    it('dispose during a run: the remaining mints are not synced', async () => {
      const h = harness()
      const first = deferred()
      h.onchainReceive.sync.mockReturnValueOnce(first.promise)
      await h.lifecycle.activate()
      await tick()

      await h.lifecycle.dispose()
      first.resolve(0)
      await tick()

      expect(syncedUrls(h)).toEqual([MINTS[0]])
    })
  })

  describe('observer attachment survives the activation memo being cleared', () => {
    const attached = () => [
      observers.connectMintQuoteObserver,
      observers.connectSendTokenObserver,
      observers.connectTransferSdkBridge,
      observers.connectCocoEventBridge,
    ]

    it('watchers fail with a real DatabaseClosedError, retry on the SAME manager: observers attached once, watchers ran twice', async () => {
      const manager = {}
      runtime.getCashuRuntimeManager.mockResolvedValue(manager)
      runtime.enableCashuWatchers
        .mockRejectedValueOnce(new Dexie.DatabaseClosedError())
        .mockResolvedValueOnce(undefined)
      const { lifecycle } = harness()

      const first = await lifecycle.activate().catch((e) => e)
      expect(first.name).toBe('DatabaseClosedError')
      expect(isStorageInitFailure(first)).toBe(false)
      await lifecycle.activate()

      for (const connect of attached()) expect(connect).toHaveBeenCalledTimes(1)
      expect(runtime.enableCashuWatchers).toHaveBeenCalledTimes(2)
    })

    it('a different manager instance on a later run attaches all four again', async () => {
      const m1 = { id: 1 }
      const m2 = { id: 2 }
      runtime.getCashuRuntimeManager.mockResolvedValueOnce(m1).mockResolvedValueOnce(m2)
      runtime.enableCashuWatchers.mockRejectedValueOnce(new Dexie.DatabaseClosedError()).mockResolvedValue(undefined)
      const { lifecycle } = harness()

      await lifecycle.activate().catch(() => {})
      await lifecycle.activate()

      for (const connect of attached()) {
        expect(connect).toHaveBeenCalledTimes(2)
        expect(connect.mock.calls[0][0]).toBe(m1)
        expect(connect.mock.calls[1][0]).toBe(m2)
      }
    })

    it('a connect throwing midway leaves the manager unmarked: the retry attaches all four', async () => {
      const manager = {}
      runtime.getCashuRuntimeManager.mockResolvedValue(manager)
      observers.connectSendTokenObserver.mockImplementationOnce(() => { throw new Error('connect failed') })
      const { lifecycle } = harness()

      await expect(lifecycle.activate()).rejects.toThrow('connect failed')
      // Documented partial state: only the mint-quote observer had attached when it threw.
      expect(observers.connectMintQuoteObserver).toHaveBeenCalledTimes(1)
      expect(observers.connectTransferSdkBridge).not.toHaveBeenCalled()
      expect(observers.connectCocoEventBridge).not.toHaveBeenCalled()

      await lifecycle.activate()
      // Retry re-runs all four (the real mint-quote/send-token/transfer connects call their
      // own disconnect first, so re-attaching is idempotent; the mocks here only count calls).
      expect(observers.connectMintQuoteObserver).toHaveBeenCalledTimes(2)
      expect(observers.connectSendTokenObserver).toHaveBeenCalledTimes(2)
      expect(observers.connectTransferSdkBridge).toHaveBeenCalledTimes(1)
      expect(observers.connectCocoEventBridge).toHaveBeenCalledTimes(1)
    })

    it('a non-storage first-await failure is still tagged storageInit (fail-closed product decision)', async () => {
      // Pins the current decision: ANY rejection of the first getCashuRuntimeManager() await,
      // even a locked-wallet seed error, is surfaced as a wallet-storage failure.
      const original = new Error('Seed not available: wallet must be unlocked first')
      runtime.getCashuRuntimeManager.mockRejectedValueOnce(original)
      const err = await harness().lifecycle.activate().catch((e) => e)
      expect(isStorageInitFailure(err)).toBe(true)
      expect(err.cause).toBe(original)
    })
  })
})
