/**
 * Regression: a melt the mint holds open (a swap-out's hold invoice) must not block
 * manager init — the sweep that settles it needs the initialized manager.
 */
import { describe, it, expect, vi } from 'vitest'

const calls = vi.hoisted(() => ({ order: [] as string[], meltRecovery: vi.fn() }))

vi.mock('@/modules/cashu/internal/logger', () => ({
  cocoLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock('@cashu/coco-core', () => ({
  Manager: class {
    ops = {
      send: { recovery: { run: async () => { calls.order.push('send-recovery') } } },
      melt: { recovery: { run: () => { calls.order.push('melt-recovery'); return calls.meltRecovery() } } },
    }
    async initPlugins() {}
    async reconcileLegacyMintQuotes() {}
    async enableMintOperationWatcher() {}
    async enableProofStateWatcher() {}
    async enableMeltQuoteWatcher() {}
    async enableMintOperationProcessor() {}
    async enableMeltSettlementProcessor() {}
    async recoverPendingPaymentRequestReceiveAttempts() { calls.order.push('pr-recovery') }
    async recoverPendingMintOperations() { calls.order.push('mint-recovery') }
  },
}))

import { initializeCocoManager } from '@/modules/cashu/internal/coco-init'

const config = { repo: { init: async () => {} }, seedGetter: async () => new Uint8Array(64) } as never

describe('initializeCocoManager', () => {
  it('resolves while melt recovery is still pending', async () => {
    calls.order.length = 0
    calls.meltRecovery.mockReturnValue(new Promise(() => {}))
    await expect(initializeCocoManager(config)).resolves.toBeDefined()
    expect(calls.order).toEqual(['send-recovery', 'melt-recovery', 'pr-recovery', 'mint-recovery'])
  })

  it('swallows a failing melt recovery', async () => {
    calls.meltRecovery.mockReturnValue(Promise.reject(new Error('mint down')))
    await expect(initializeCocoManager(config)).resolves.toBeDefined()
    await Promise.resolve()
  })
})
