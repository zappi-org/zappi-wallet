import { vi } from 'vitest'
import type { ServiceRegistry } from '@/core/ports/driving/service-registry'

export type ServiceRegistryOverrides = { [K in keyof ServiceRegistry]?: Record<string, unknown> }

const stubs = (...names: string[]) => Object.fromEntries(names.map((n) => [n, vi.fn()]))

/** Full ServiceRegistry of vi.fn() stubs; `overrides` are merged per service. */
export function createMockRegistry(overrides: ServiceRegistryOverrides = {}): ServiceRegistry {
  const base = {
    eventBus: { emit: vi.fn(), on: vi.fn().mockReturnValue(() => {}), off: vi.fn() },
    payment: stubs('getAccounts', 'getMethodsForAccount', 'send', 'receive', 'redeem', 'estimateFee', 'recoverAll'),
    balance: stubs('getTotal', 'getByModule'),
    swap: stubs('getAvailableSwaps', 'estimateSwap', 'executeSwap'),
    swapOut: stubs('isEnabled', 'listOffers', 'quote', 'start', 'resumeAll', 'get', 'listActive', 'listRecent', 'inFlightAmount'),
    contact: stubs('list', 'getById', 'findByAddress', 'create', 'update', 'delete'),
    inputRouter: stubs('classify'),
    addressResolver: stubs('resolve'),
    profile: stubs('getProfile', 'updateProfile', 'publish'),
    mintInfo: stubs('getInfo'),
    recoveryScheduler: {
      reconcile: vi.fn().mockResolvedValue({ settled: 0, reclaimed: 0, failed: 0, cleaned: 0 }),
      recoverTargeted: vi.fn().mockResolvedValue({ moduleId: 'cashu', recovered: 0, failed: 0 }),
      drainReviewQueue: vi.fn().mockResolvedValue({ redeemed: 0, amount: 0 }),
      runFullNetworkRecovery: vi.fn().mockResolvedValue({ moduleId: 'cashu', recovered: 0, failed: 0 }),
    },
    incomingReviewQueue: {
      enqueue: vi.fn(),
      listAll: vi.fn().mockResolvedValue([]),
      listByMint: vi.fn().mockResolvedValue([]),
      close: vi.fn(),
      hold: vi.fn(),
      listClosed: vi.fn().mockResolvedValue([]),
    },
    recovery: stubs('syncAll', 'reconstructState', 'resyncFull', 'retryFailedIncomings', 'getFailedIncomings', 'getSyncStatus', 'cleanupOldData'),
    reclaim: stubs('reclaim', 'finalizeSend', 'markSendReclaimed'),
    incomingPayment: stubs('processIncoming'),
    processedStore: stubs('save', 'exists', 'existsByTxId', 'findById', 'findByTxId'),
    nostrGateway: stubs('sendPrivateDirectMessage'),
    pendingItems: stubs('getByMint', 'getAll', 'getActivePendingQuotes', 'checkEffectiveExpiry', 'expireById'),
    mintMetadata: {},
    mintHealth: {},
    crypto: {},
    receiveRequest: {},
    transactionMgmt: stubs('getById'),
    inputParser: {},
    paymentRequest: {},
    routing: {},
    paymentAlias: {},
    trustRegistry: stubs('isTrusted', 'addTrust', 'revokeTrust', 'getTrustedAccounts'),
    support: {},
    nostrDirectPayment: stubs('resolve'),
    externalWalletRecovery: stubs('recoverFromMnemonic'),
    diagnostics: { readNetCounters: vi.fn().mockResolvedValue({}), recordDbUpgradeFailed: vi.fn() },
    transferLifecycle: stubs('initiateTransfer', 'pollPendingTransfers', 'reclaimTransfer', 'processIncomingTransfer', 'claimIncomingTransfer', 'recoverTransfers'),
  }
  const merged: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(overrides)) {
    merged[key] = { ...(base as Record<string, object>)[key], ...value }
  }
  return merged as unknown as ServiceRegistry
}
