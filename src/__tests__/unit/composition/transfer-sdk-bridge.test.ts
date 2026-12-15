/**
 * Transfer SDK Bridge — Coco push events → TLS state transitions.
 *
 * The melt-op:finalized / melt-op:rolled-back bridges are a prerequisite for
 * replacing the unlock-time melt refresh loop with reconcile: without this push
 * path, a melt failure in a live session wouldn't reach the UI until the next unlock.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { incrementNetCounter } from '@/adapters/telemetry/net-counters'
import {
  connectTransferSdkBridge,
  disconnectTransferSdkBridge,
} from '@/composition/transfer-sdk-bridge'
import { markQuoteAsSwap, unmarkQuoteAsSwap } from '@/modules/cashu/internal/swap-quote-tracker'
import { createMockManager } from '@/__tests__/mocks'
import type { TransferLifecycleService } from '@/core/services/transfer-lifecycle.service'

vi.mock('@/adapters/telemetry/net-counters', () => ({ incrementNetCounter: vi.fn() }))

const pushCount = () =>
  vi.mocked(incrementNetCounter).mock.calls.filter(([name]) => name === 'coco_push_received').length

const MINT = 'https://mint.example.com'
const paid = (quoteId: string, mintUrl = MINT) => ({ mintUrl, quoteId, quote: { state: 'PAID' } })
const finalized = (quoteId: string, mintUrl = MINT) => ({ mintUrl, operation: { quoteId, state: 'finalized' } })

const makeManager = createMockManager

function makeLifecycle() {
  return {
    resolveByOperationRef: vi.fn().mockResolvedValue(true),
    resolveReclaimByOperationRef: vi.fn().mockResolvedValue(true),
  } as unknown as TransferLifecycleService & {
    resolveByOperationRef: ReturnType<typeof vi.fn>
    resolveReclaimByOperationRef: ReturnType<typeof vi.fn>
  }
}

describe('connectTransferSdkBridge', () => {
  beforeEach(() => {
    disconnectTransferSdkBridge()
    vi.mocked(incrementNetCounter).mockClear()
  })

  it('subscribes to all six lifecycle events', () => {
    const { manager, handlers } = makeManager()
    connectTransferSdkBridge(manager, makeLifecycle())

    expect(Object.keys(handlers).sort()).toEqual([
      'melt-op:finalized',
      'melt-op:rolled-back',
      'melt-quote:updated',
      'mint-op:finalized',
      'send:finalized',
      'send:rolled-back',
    ])
  })

  it('melt-op:finalized resolves the transfer as settled (paid redundancy)', async () => {
    const { manager, handlers } = makeManager()
    const lifecycle = makeLifecycle()
    connectTransferSdkBridge(manager, lifecycle)

    await handlers['melt-op:finalized'](finalized('quote-1'))

    expect(lifecycle.resolveByOperationRef).toHaveBeenCalledWith('quote-1', 'settled')
  })

  it('an immediately finalized send (melt-op:finalized only) settles once and counts one push', async () => {
    const { manager, handlers } = makeManager()
    const lifecycle = makeLifecycle()
    connectTransferSdkBridge(manager, lifecycle)

    await handlers['melt-op:finalized'](finalized('quote-imm'))
    await handlers['melt-op:finalized'](finalized('quote-imm'))

    expect(lifecycle.resolveByOperationRef).toHaveBeenCalledTimes(1)
    expect(lifecycle.resolveByOperationRef).toHaveBeenCalledWith('quote-imm', 'settled')
    expect(pushCount()).toBe(1)
  })

  it('melt-quote:updated PAID + melt-op:finalized for the same mint+quote count and settle once', async () => {
    const { manager, handlers } = makeManager()
    const lifecycle = makeLifecycle()
    connectTransferSdkBridge(manager, lifecycle)

    await handlers['melt-quote:updated'](paid('quote-2'))
    await handlers['melt-op:finalized'](finalized('quote-2'))

    expect(lifecycle.resolveByOperationRef).toHaveBeenCalledTimes(1)
    expect(pushCount()).toBe(1)
  })

  it('a non-PAID melt-quote:updated is ignored (no settle, no counter)', async () => {
    const { manager, handlers } = makeManager()
    const lifecycle = makeLifecycle()
    connectTransferSdkBridge(manager, lifecycle)

    await handlers['melt-quote:updated']({ mintUrl: MINT, quoteId: 'quote-3', quote: { state: 'PENDING' } })

    expect(lifecycle.resolveByOperationRef).not.toHaveBeenCalled()
    expect(pushCount()).toBe(0)
  })

  it('the same quoteId on two mints is not deduped', async () => {
    const { manager, handlers } = makeManager()
    const lifecycle = makeLifecycle()
    connectTransferSdkBridge(manager, lifecycle)

    await handlers['melt-quote:updated'](paid('quote-x', 'https://mint-a'))
    await handlers['melt-quote:updated'](paid('quote-x', 'https://mint-b'))

    expect(lifecycle.resolveByOperationRef).toHaveBeenCalledTimes(2)
    expect(pushCount()).toBe(2)
  })

  it('a PAID event arriving before the transfer exists does not burn the settle key', async () => {
    const { manager, handlers } = makeManager()
    const lifecycle = makeLifecycle()
    lifecycle.resolveByOperationRef.mockResolvedValueOnce(false).mockResolvedValue(true)
    connectTransferSdkBridge(manager, lifecycle)

    await handlers['melt-quote:updated'](paid('quote-late'))
    await handlers['melt-op:finalized'](finalized('quote-late'))
    // Now settled: a further event must not resolve again.
    await handlers['melt-quote:updated'](paid('quote-late'))

    expect(lifecycle.resolveByOperationRef).toHaveBeenCalledTimes(2)
    expect(lifecycle.resolveByOperationRef).toHaveBeenLastCalledWith('quote-late', 'settled')
    // The retry for the same quote does not double-count the push.
    expect(pushCount()).toBe(1)
  })

  it('melt-op:rolled-back resolves the transfer as failed (live-failure delivery path)', async () => {
    const { manager, handlers } = makeManager()
    const lifecycle = makeLifecycle()
    connectTransferSdkBridge(manager, lifecycle)

    await handlers['melt-op:rolled-back']({ operationId: 'op-2' })

    expect(lifecycle.resolveByOperationRef).toHaveBeenCalledWith('op-2', 'failed')
  })

  it('send:rolled-back resolves the transfer as a reclaim (not a failure)', async () => {
    const { manager, handlers } = makeManager()
    const lifecycle = makeLifecycle()
    connectTransferSdkBridge(manager, lifecycle)

    await handlers['send:rolled-back']({ operationId: 'op-r' })

    expect(lifecycle.resolveReclaimByOperationRef).toHaveBeenCalledWith('op-r')
    // An active rolled-back send is a reclaim — never routed through the failed path
    expect(lifecycle.resolveByOperationRef).not.toHaveBeenCalled()
  })

  it('swallows a resolve exception so the event pipeline is not killed', async () => {
    const { manager, handlers } = makeManager()
    const lifecycle = makeLifecycle()
    lifecycle.resolveByOperationRef.mockRejectedValue(new Error('db down'))
    connectTransferSdkBridge(manager, lifecycle)

    await expect(
      handlers['melt-op:rolled-back']({ operationId: 'op-3' }),
    ).resolves.toBeUndefined()
  })

  it('mint-op:finalized ignores internal swap finalizations', async () => {
    const { manager, handlers } = makeManager()
    const lifecycle = makeLifecycle()
    connectTransferSdkBridge(manager, lifecycle)

    markQuoteAsSwap('swap-quote-1')
    try {
      await handlers['mint-op:finalized']({
        operation: { quoteId: 'swap-quote-1' },
      })
    } finally {
      unmarkQuoteAsSwap('swap-quote-1')
    }

    expect(lifecycle.resolveByOperationRef).not.toHaveBeenCalled()
  })

  // an onchain deposit is not a transfer: no push count, no transfer resolution
  it.each([
    ['onchain', 0, 0],
    ['bolt11', 1, 1],
  ])('mint-op:finalized of a %s op counts %i push and resolves %i time(s)', async (method, pushes, resolves) => {
    const { manager, handlers } = makeManager()
    const lifecycle = makeLifecycle()
    connectTransferSdkBridge(manager, lifecycle)

    await handlers['mint-op:finalized']({ mintUrl: MINT, operation: { method, quoteId: 'quote-m', state: 'finalized' } })

    expect(pushCount()).toBe(pushes)
    expect(lifecycle.resolveByOperationRef).toHaveBeenCalledTimes(resolves)
  })

  it('disconnect unsubscribes every handler', () => {
    const { manager, unsubs } = makeManager()
    const stop = connectTransferSdkBridge(manager, makeLifecycle())

    stop()

    for (const unsub of unsubs) {
      expect(unsub).toHaveBeenCalledTimes(1)
    }
  })
})
