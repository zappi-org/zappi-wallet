/** bootstrap wiring: diagnostics.recordDbUpgradeFailed -> net counter increment + flush. */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const counters = vi.hoisted(() => ({
  incrementNetCounter: vi.fn(),
  flushNetCounters: vi.fn(),
}))
vi.mock('@/adapters/telemetry/net-counters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/adapters/telemetry/net-counters')>()),
  incrementNetCounter: counters.incrementNetCounter,
  flushNetCounters: counters.flushNetCounters,
}))

vi.mock('@/adapters/nostr/nostr-gateway', () => ({
  CURSOR_EOSE_TIMEOUT_MS: 24 * 60 * 60 * 1000,
  NostrGatewayAdapter: class MockNostrGateway {
    connect = vi.fn().mockResolvedValue(undefined)
    disconnect = vi.fn()
    publish = vi.fn()
    queryEvents = vi.fn().mockResolvedValue([])
    subscribe = vi.fn().mockReturnValue(() => {})
    subscribeGiftWraps = vi.fn().mockReturnValue(() => {})
    fetchGiftWraps = vi.fn().mockResolvedValue([])
    sendPrivateDirectMessage = vi.fn()
    sendGiftWrap = vi.fn()
    getRelayStatus = vi.fn().mockReturnValue([])
    constructor() {
    }
  },
}))

vi.mock('@/modules/cashu/cashu-runtime', () => ({
  getCashuRuntimeManager: vi.fn().mockResolvedValue({
    on: vi.fn().mockReturnValue(() => {}),
  }),
  enableCashuWatchers: vi.fn().mockResolvedValue(undefined),
  pauseCashuSubscriptions: vi.fn().mockResolvedValue(undefined),
  resumeCashuSubscriptions: vi.fn().mockResolvedValue(undefined),
  recheckCashuPendingMintQuotes: vi.fn().mockResolvedValue(undefined),
  getCashuKeyring: vi.fn().mockResolvedValue({}),
}))

vi.mock('@/modules/cashu/internal/cashu-recovery', () => ({
  cleanAndRecoverStaleMintOps: vi.fn().mockResolvedValue({ recovered: 0, abandoned: 0, failed: 0 }),
}))

vi.mock('@/modules/cashu/create-cashu-backend', () => ({
  createCashuBackend: vi.fn().mockReturnValue({
    receiveToken: vi.fn(),
    redeemPendingReceivedTokens: vi.fn().mockResolvedValue({ redeemed: 0, failed: 0 }),
  }),
}))

vi.mock('@/modules/cashu/cashu.module', () => ({
  CashuModule: class {
    id = 'cashu'
    initialize = vi.fn()
    dispose = vi.fn()
    isEnabled = vi.fn().mockReturnValue(false)
    getPaymentAdapters = vi.fn().mockReturnValue([])
    getCapabilities = vi.fn().mockReturnValue([])
    getBalance = vi.fn().mockResolvedValue({ moduleId: 'cashu', accounts: [], total: { value: 0n, unit: 'sat' } })
    on = vi.fn().mockReturnValue(() => {})
    recoverAccount = vi.fn()
  },
}))

import { createBootstrap } from '@/composition/bootstrap'

describe('bootstrap diagnostics.recordDbUpgradeFailed', () => {
  beforeEach(() => {
    counters.incrementNetCounter.mockClear()
    counters.flushNetCounters.mockClear().mockResolvedValue(undefined)
  })

  it('increments coco_db_upgrade_failed and then attempts a flush', () => {
    const result = createBootstrap({ nostrPrivateKeyHex: 'a'.repeat(64), bip39Seed: new Uint8Array(64).fill(1) })
    result.diagnostics.recordDbUpgradeFailed?.()
    expect(counters.incrementNetCounter).toHaveBeenCalledWith('coco_db_upgrade_failed')
    expect(counters.flushNetCounters).toHaveBeenCalledTimes(1)
    expect(counters.incrementNetCounter.mock.invocationCallOrder[0]).toBeLessThan(
      counters.flushNetCounters.mock.invocationCallOrder[0],
    )
    result.dispose()
  })

  it('a rejecting flush does not throw out of the recorder', async () => {
    counters.flushNetCounters.mockRejectedValueOnce(new Error('db gone'))
    const result = createBootstrap({ nostrPrivateKeyHex: 'a'.repeat(64), bip39Seed: new Uint8Array(64).fill(1) })
    expect(() => result.diagnostics.recordDbUpgradeFailed?.()).not.toThrow()
    await Promise.resolve()
    result.dispose()
  })
})
