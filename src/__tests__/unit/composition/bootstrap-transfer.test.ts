import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  lifecycleArgs: [] as unknown[][],
  onchainOperator: { protocol: 'onchain' },
  createCashuOnchainSendOperator: vi.fn(),
}))

vi.mock('@/modules/cashu', () => ({ createCashuOnchainSendOperator: mocks.createCashuOnchainSendOperator }))
vi.mock('@/adapters/storage/dexie/dexie-pending-transfer-store', () => ({ DexiePendingTransferStore: class {} }))
vi.mock('@/adapters/codec/token-codec.adapter', () => ({ TokenCodecAdapter: class {} }))
vi.mock('@/modules/cashu/adapters/cashu-bolt11.adapter', () => ({ CashuBolt11Adapter: class { protocol = 'bolt11' } }))
vi.mock('@/modules/cashu/adapters/cashu-ecash.adapter', () => ({ CashuEcashAdapter: class { protocol = 'ecash' } }))
vi.mock('@/adapters/telemetry/net-counters', () => ({ incrementNetCounter: vi.fn() }))
vi.mock('@/composition/gift-wrap-settlement.bridge', () => ({ connectGiftWrapSettlementBridge: vi.fn(() => vi.fn()) }))
vi.mock('@/core/services/transfer-lifecycle.service', () => ({
  TransferLifecycleService: class {
    constructor(...args: unknown[]) { mocks.lifecycleArgs.push(args) }
  },
}))

import { assembleTransferLifecycle } from '@/composition/bootstrap-transfer'

describe('assembleTransferLifecycle operators', () => {
  it('registers bolt11, ecash and the onchain send operator by protocol key', () => {
    mocks.createCashuOnchainSendOperator.mockReturnValue(mocks.onchainOperator)
    assembleTransferLifecycle({
      cashuBackend: {}, outgoingTransport: {}, eventBus: {}, operationMap: {}, nostrGateway: {},
    } as never)

    const operators = mocks.lifecycleArgs[0][1] as Map<string, unknown>
    expect([...operators.keys()]).toStrictEqual(expect.arrayContaining(['bolt11', 'ecash', 'onchain']))
    expect(operators.get('onchain')).toBe(mocks.onchainOperator)
    expect(mocks.createCashuOnchainSendOperator).toHaveBeenCalledOnce()
  })
})
