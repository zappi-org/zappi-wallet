/** createLifecycle(): the account backup scheduler follows activate, pause and dispose. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLifecycle } from '@/composition/bootstrap-lifecycle'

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
vi.mock('@/composition/exchange-rate', () => ({ exchangeRateService: { refreshIfStale: vi.fn() } }))
vi.mock('@/composition/mint-quote-observer', () => ({
  injectDependencies: observers.injectDependencies,
  connectMintQuoteObserver: observers.connectMintQuoteObserver,
}))
vi.mock('@/composition/send-token-observer', () => ({ connectSendTokenObserver: observers.connectSendTokenObserver }))
vi.mock('@/composition/transfer-sdk-bridge', () => ({ connectTransferSdkBridge: observers.connectTransferSdkBridge }))
vi.mock('@/composition/coco-event-bridge', () => ({ connectCocoEventBridge: observers.connectCocoEventBridge }))

function harness(
  withScheduler = true,
  relation?: { expireStaleRequests: () => Promise<number> },
  paymentRequests?: { expireStale: () => Promise<number> },
  syncs?: { start: () => void; stop: () => void }[],
) {
  const scheduler = { start: vi.fn(), flush: vi.fn().mockResolvedValue(undefined), stop: vi.fn().mockResolvedValue(undefined) }
  const watcher = { start: vi.fn().mockResolvedValue(undefined), stop: vi.fn(), waitForIdle: vi.fn().mockResolvedValue(undefined) }
  const incoming = { start: vi.fn(), stop: vi.fn() }
  const transfers = {
    stopPolling: vi.fn(), stopStuckSweep: vi.fn(), startPolling: vi.fn(), startStuckSweep: vi.fn(),
    recoverTransfers: vi.fn().mockResolvedValue(undefined), ensureSweepScheduled: vi.fn(),
  }
  const gateway = { disconnect: vi.fn().mockResolvedValue(undefined), connect: vi.fn().mockResolvedValue(undefined) }
  const lifecycle = createLifecycle({
    nostrPrivateKeyHex: '1'.repeat(64),
    killSwitches: {},
    eventBus: { on: vi.fn(() => vi.fn()) },
    operationMap: {},
    txRepo: {},
    incomingReviewQueue: { listAll: vi.fn().mockResolvedValue([]) },
    getNpubcashWatcher: () => watcher,
    getIncomingSubscription: () => incoming,
    getReclaim: () => ({}),
    getMintHealth: () => ({ checkAllMints: vi.fn() }),
    transferLifecycle: transfers,
    nostrGateway: gateway,
    getAccountBackupScheduler: withScheduler ? () => scheduler : undefined,
    getRelation: relation ? () => relation : undefined,
    getFriendPaymentRequests: paymentRequests ? () => paymentRequests : undefined,
    getSettingsSyncs: syncs ? () => syncs : undefined,
  } as unknown as Parameters<typeof createLifecycle>[0])
  return { lifecycle, scheduler }
}

describe('lifecycle and the account backup scheduler', () => {
  beforeEach(() => {
    runtime.getCashuRuntimeManager.mockReset().mockResolvedValue({})
    runtime.enableCashuWatchers.mockReset().mockResolvedValue(undefined)
    runtime.pauseCashuSubscriptions.mockReset().mockResolvedValue(undefined)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('starts when the wallet activates, not before', async () => {
    const { lifecycle, scheduler } = harness()
    expect(scheduler.start).not.toHaveBeenCalled()

    await lifecycle.activate()

    expect(scheduler.start).toHaveBeenCalledTimes(1)
  })

  it('saves what is waiting when the app goes to the background, before it waits on the cashu pause', async () => {
    let release!: () => void
    runtime.pauseCashuSubscriptions.mockImplementationOnce(() => new Promise<void>((r) => { release = r }))
    const { lifecycle, scheduler } = harness()
    await lifecycle.activate()

    const pausing = lifecycle.onPause()
    expect(scheduler.flush).toHaveBeenCalledTimes(1)
    release()
    await pausing
  })

  it('stops when the lifecycle is disposed', async () => {
    const { lifecycle, scheduler } = harness()
    await lifecycle.activate()

    await lifecycle.dispose()

    expect(scheduler.stop).toHaveBeenCalledTimes(1)
  })

  it('dispose waits for a save that already started, so the data is not erased under it', async () => {
    const { lifecycle, scheduler } = harness()
    let finish!: () => void
    scheduler.stop.mockReturnValueOnce(new Promise<void>((r) => { finish = r }))
    await lifecycle.activate()
    let disposed = false

    const disposing = Promise.resolve(lifecycle.dispose()).then(() => { disposed = true })
    await new Promise((r) => setTimeout(r, 0))
    expect(disposed).toBe(false)
    finish()
    await disposing

    expect(disposed).toBe(true)
  })

  it('works with no scheduler, as when the kill switch is on', async () => {
    const { lifecycle } = harness(false)

    await lifecycle.activate()
    await lifecycle.onPause()
    await expect(lifecycle.dispose()).resolves.toBeUndefined()
  })

  it('ends requests nobody answered each time the wallet activates', async () => {
    const relation = { expireStaleRequests: vi.fn().mockResolvedValue(0) }
    const { lifecycle } = harness(true, relation)
    expect(relation.expireStaleRequests).not.toHaveBeenCalled()

    await lifecycle.activate()

    expect(relation.expireStaleRequests).toHaveBeenCalledTimes(1)
  })

  it('still activates when ending old requests fails', async () => {
    const relation = { expireStaleRequests: vi.fn().mockRejectedValue(new Error('disk full')) }
    const { lifecycle, scheduler } = harness(true, relation)

    await expect(lifecycle.activate()).resolves.not.toThrow()
    await Promise.resolve()

    expect(scheduler.start).toHaveBeenCalledTimes(1)
  })

  it('ends payment requests nobody answered each time the wallet activates, and still activates when that fails', async () => {
    const paymentRequests = { expireStale: vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(0) }
    const { lifecycle, scheduler } = harness(true, undefined, paymentRequests)

    await expect(lifecycle.activate()).resolves.not.toThrow()
    await Promise.resolve()

    expect(paymentRequests.expireStale).toHaveBeenCalledTimes(1)
    expect(scheduler.start).toHaveBeenCalledTimes(1)
  })

  it('starts every settings sync when the wallet activates, and stops each of them when it is disposed', async () => {
    const cards = { start: vi.fn(), stop: vi.fn() }
    const mints = { start: vi.fn(), stop: vi.fn() }
    const { lifecycle } = harness(true, undefined, undefined, [cards, mints])

    await lifecycle.activate()
    expect(cards.start).toHaveBeenCalledTimes(1)
    expect(mints.start).toHaveBeenCalledTimes(1)
    expect(cards.stop).not.toHaveBeenCalled()
    expect(mints.stop).not.toHaveBeenCalled()

    await lifecycle.dispose()
    expect(cards.stop).toHaveBeenCalledTimes(1)
    expect(mints.stop).toHaveBeenCalledTimes(1)
  })

  it('dispose waits for a settings send that already started, whichever sync it is, so the data is not erased under it', async () => {
    let finish!: () => void
    const quick = { start: vi.fn(), stop: vi.fn().mockResolvedValue(undefined) }
    const slow = { start: vi.fn(), stop: vi.fn().mockReturnValue(new Promise<void>((r) => { finish = r })) }
    const { lifecycle } = harness(true, undefined, undefined, [quick, slow] as unknown as { start: () => void; stop: () => void }[])
    await lifecycle.activate()
    let disposed = false

    const disposing = Promise.resolve(lifecycle.dispose()).then(() => { disposed = true })
    await new Promise((r) => setTimeout(r, 0))
    expect(disposed).toBe(false)
    finish()
    await disposing

    expect(disposed).toBe(true)
  })
})
