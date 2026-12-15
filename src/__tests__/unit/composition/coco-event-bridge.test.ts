/**
 * CocoEventBridge — contract safety net for SDK → domain event translation.
 *
 * This bridge is the sole SDK-side origin of balance:changed. Pinned contracts:
 * - proofs:* (5 kinds) / mint-op:finalized / melt-quote:updated(PAID) → balance:changed
 * - mint-op:finalized(finalized) → receive:settled (+isSwapStep flag)
 * - one initial balance:changed on connect (shows balance right after bootstrap)
 * - all subscriptions released on disconnect
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Amount } from '@cashu/coco-core'
import { connectCocoEventBridge } from '@/composition/coco-event-bridge'
import { markQuoteAsSwap, unmarkQuoteAsSwap } from '@/modules/cashu'
import { createMockManager } from '@/__tests__/mocks'
import type { EventBus } from '@/core/events/event-bus'

const makeManager = createMockManager

describe('CocoEventBridge', () => {
  let emit: ReturnType<typeof vi.fn>
  let eventBus: EventBus

  beforeEach(() => {
    emit = vi.fn()
    eventBus = { emit } as unknown as EventBus
  })

  function balanceChangedCount(): number {
    return emit.mock.calls.filter(([e]) => e.type === 'balance:changed').length
  }

  it('emits an initial balance:changed once on connect', () => {
    const { manager } = makeManager()
    connectCocoEventBridge(manager, eventBus)
    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledWith({
      type: 'balance:changed',
      payload: { moduleId: 'cashu', accountId: '' },
    })
  })

  it.each(['proofs:saved', 'proofs:state-changed', 'proofs:deleted', 'proofs:wiped', 'proofs:released'])(
    '%s → balance:changed',
    (event) => {
      const { manager, handlers } = makeManager()
      connectCocoEventBridge(manager, eventBus)
      emit.mockClear()

      handlers[event]({})
      expect(balanceChangedCount()).toBe(1)
    },
  )

  it('melt-quote:updated PAID → balance:changed', () => {
    const { manager, handlers } = makeManager()
    connectCocoEventBridge(manager, eventBus)
    emit.mockClear()

    handlers['melt-quote:updated']({ mintUrl: 'https://m1', quoteId: 'q1', quote: { state: 'PAID' } })
    expect(balanceChangedCount()).toBe(1)
  })

  it('melt-quote:updated PAID is deduped by mintUrl+quoteId; a non-PAID update is ignored', () => {
    const { manager, handlers } = makeManager()
    connectCocoEventBridge(manager, eventBus)
    emit.mockClear()
    const paid = (mintUrl: string, quoteId: string) =>
      handlers['melt-quote:updated']({ mintUrl, quoteId, quote: { state: 'PAID' } })

    handlers['melt-quote:updated']({ mintUrl: 'https://m1', quoteId: 'q1', quote: { state: 'PENDING' } })
    expect(balanceChangedCount()).toBe(0)

    paid('https://m1', 'q1')
    paid('https://m1', 'q1')
    expect(balanceChangedCount()).toBe(1)

    // Same quoteId on another mint is a different quote.
    paid('https://m2', 'q1')
    expect(balanceChangedCount()).toBe(2)
  })

  it('mint-op:finalized(finalized) → balance:changed + receive:settled', () => {
    const { manager, handlers } = makeManager()
    connectCocoEventBridge(manager, eventBus)
    emit.mockClear()

    handlers['mint-op:finalized']({
      operation: { state: 'finalized', quoteId: 'quote-1', amount: Amount.from(21) },
      mintUrl: 'https://mint.example.com',
    })

    expect(balanceChangedCount()).toBe(1)
    expect(emit).toHaveBeenCalledWith({
      type: 'receive:settled',
      payload: {
        requestId: 'quote-1',
        amount: 21,
        accountId: 'https://mint.example.com',
        method: 'bolt11',
        isSwapStep: false,
      },
    })
  })

  // onchain deposits are recorded by OnchainReceiveService; the bridge only reports the balance change
  it.each([
    ['onchain', 0],
    ['bolt11', 1],
  ])('a finalized %s op emits balance:changed and %i receive:settled', (method, settled) => {
    const { manager, handlers } = makeManager()
    connectCocoEventBridge(manager, eventBus)
    emit.mockClear()

    handlers['mint-op:finalized']({
      operation: { method, state: 'finalized', quoteId: 'quote-m', amount: Amount.from(21) },
      mintUrl: 'https://mint.example.com',
    })

    expect(balanceChangedCount()).toBe(1)
    const settledEvents = emit.mock.calls.filter(([e]) => e.type === 'receive:settled')
    expect(settledEvents.map(([e]) => e.payload.method)).toStrictEqual(settled ? ['bolt11'] : [])
  })

  it('swap quote is flagged isSwapStep=true on receive:settled', () => {
    const { manager, handlers } = makeManager()
    connectCocoEventBridge(manager, eventBus)
    emit.mockClear()

    markQuoteAsSwap('quote-swap')
    try {
      handlers['mint-op:finalized']({
        operation: { state: 'finalized', quoteId: 'quote-swap', amount: Amount.from(21) },
        mintUrl: 'https://mint.example.com',
      })
      const settled = emit.mock.calls.find(([e]) => e.type === 'receive:settled')?.[0]
      expect(settled?.payload.isSwapStep).toBe(true)
    } finally {
      unmarkQuoteAsSwap('quote-swap')
    }
  })

  it('throws on an amount above Number.MAX_SAFE_INTEGER instead of emitting a lossy number', () => {
    const { manager, handlers } = makeManager()
    connectCocoEventBridge(manager, eventBus)
    emit.mockClear()

    expect(() =>
      handlers['mint-op:finalized']({
        operation: { state: 'finalized', quoteId: 'quote-huge', amount: Amount.from(2n ** 60n) },
        mintUrl: 'https://mint.example.com',
      }),
    ).toThrow(/MAX_SAFE_INTEGER|safe integer/)
    expect(emit.mock.calls.some(([e]) => e.type === 'receive:settled')).toBe(false)
  })

  it('non-finalized mint-op emits balance:changed only (no receive:settled)', () => {
    const { manager, handlers } = makeManager()
    connectCocoEventBridge(manager, eventBus)
    emit.mockClear()

    handlers['mint-op:finalized']({
      operation: { state: 'pending', quoteId: 'quote-p', amount: Amount.from(21) },
      mintUrl: 'https://mint.example.com',
    })

    expect(balanceChangedCount()).toBe(1)
    expect(emit.mock.calls.some(([e]) => e.type === 'receive:settled')).toBe(false)
  })

  it('releases all 7 subscriptions (proofs 5 + mint-op + melt) on disconnect', () => {
    const { manager, unsubs } = makeManager()
    const disconnect = connectCocoEventBridge(manager, eventBus)

    disconnect()

    expect(unsubs).toHaveLength(7)
    for (const unsub of unsubs) {
      expect(unsub).toHaveBeenCalledTimes(1)
    }
  })
})
