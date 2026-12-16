import { describe, expect, it, vi } from 'vitest'
import { createEventBus } from '@/core/events/event-bus'
import { connectSwapPush, swapPushSettings, type SwapPushDeps } from '@/composition/swap-push.observer'
import { useAppStore } from '@/store'
import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'
import { createPushGatewayMock } from '@/__tests__/helpers/push.mock'

const NOW = 1_800_000_000_000
const TARGET = 'ab'.repeat(32)
const PAYOUT_TXID = 'cd'.repeat(32)

function view(patch: Partial<SwapOutView> = {}): SwapOutView {
  return {
    id: 'p1',
    mintUrl: 'https://mint.example',
    offerId: 'o',
    identifier: 'i',
    destination: 'bc1qdest',
    sendAmount: 100000,
    receiveAmount: 99000,
    stage: 'paying',
    phase: 'submitted',
    payoutTxId: null,
    fundingTxId: null,
    fundingConfirmations: null,
    fundingTarget: TARGET,
    dispatchedAt: NOW,
    failureReason: null,
    hasOpenPayments: true,
    deadline: { blockHeight: 300, estimatedAt: NOW + 8 * 3_600_000 },
    createdAt: NOW,
    updatedAt: NOW,
    ...patch,
  }
}

function setup(over: Partial<SwapPushDeps> = {}) {
  const eventBus = createEventBus()
  const push = createPushGatewayMock()
  let enabled = true
  const listeners = new Set<() => void>()
  const active: SwapOutView[] = []
  const deps: SwapPushDeps = {
    eventBus,
    swapOut: { listActive: async () => active },
    push,
    isEnabled: () => enabled,
    onEnabledChange: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    t: (key) => `t:${key}`,
    now: () => NOW,
    ...over,
  }
  const stop = connectSwapPush(deps)
  const emit = async (v: SwapOutView) => {
    eventBus.emit({ type: 'swap-out:updated', payload: v })
    await vi.waitFor(() => undefined)
    await Promise.resolve()
  }
  return {
    push,
    emit,
    stop,
    active,
    setEnabled: (next: boolean) => {
      enabled = next
      for (const l of listeners) l()
    },
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('swap push observer', () => {
  it('does nothing while the setting is off', async () => {
    const { push, emit, setEnabled } = setup()
    setEnabled(false)
    await emit(view())
    expect(push.watchChain).not.toHaveBeenCalled()
  })

  it('watches the funding of a paying swap with both stages and the swap tag', async () => {
    const { push, emit } = setup()
    await emit(view())
    expect(push.watchChain).toHaveBeenCalledTimes(1)
    const spec = (push.watchChain as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(spec.kind).toBe('funding')
    expect(spec.target).toBe(TARGET)
    // The swap deadline plus an hour of margin, in seconds.
    expect(spec.expiresAt).toBe(Math.floor(NOW / 1000) + 8 * 3600 + 3600)
    expect(Object.keys(spec.stages).sort()).toEqual(['confirmed', 'pending'])
    expect(spec.stages.pending.tag).toBe('zappi-swap')
    expect(spec.stages.pending.title).toBe('t:push.swapFundingSeen')
    expect(spec.stages.confirmed.title).toBe('t:push.swapFundingConfirmed')
    expect(spec.stages.pending.label).not.toBe(spec.stages.confirmed.label)
  })

  it('caps the watch at seven days', async () => {
    const { push, emit } = setup()
    await emit(view({ deadline: { blockHeight: 1, estimatedAt: NOW + 30 * 86_400_000 } }))
    const spec = (push.watchChain as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(spec.expiresAt).toBe(Math.floor(NOW / 1000) + 7 * 86_400)
  })

  it('skips payouts with no funding target and stages that need no watch', async () => {
    const { push, emit } = setup()
    await emit(view({ fundingTarget: null }))
    await emit(view({ stage: 'quoted', phase: 'preparing' }))
    expect(push.watchChain).not.toHaveBeenCalled()
  })

  it('registers a watch once, not on every progress update', async () => {
    const { push, emit } = setup()
    await emit(view())
    await emit(view({ stage: 'funded', fundingTxId: 't', fundingConfirmations: 0 }))
    expect(push.watchChain).toHaveBeenCalledTimes(1)
  })

  it('retries on the next update when the registration failed', async () => {
    const { push, emit } = setup()
    ;(push.watchChain as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false)
    await emit(view())
    await flush()
    await emit(view({ updatedAt: NOW + 1 }))
    expect(push.watchChain).toHaveBeenCalledTimes(2)
  })

  it('moves from the funding watch to the payout watch once sweeping', async () => {
    const { push, emit } = setup()
    await emit(view({ stage: 'sweeping', phase: 'awaiting_confirmation', payoutTxId: PAYOUT_TXID, fundingTxId: 't' }))
    await flush()
    expect(push.unwatchChain).toHaveBeenCalledWith('funding', TARGET)
    const spec = (push.watchChain as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(spec.kind).toBe('payout')
    expect(spec.target).toBe(PAYOUT_TXID)
    expect(Object.keys(spec.stages)).toEqual(['confirmed'])
    expect(spec.stages.confirmed.title).toBe('t:push.swapPayoutConfirmed')
  })

  it.each(['completed', 'refunded', 'aborted'] as const)('stops watching when the payout is %s', async (stage) => {
    const { push, emit } = setup()
    await emit(view({ stage, payoutTxId: PAYOUT_TXID }))
    await flush()
    expect(push.unwatchChain).toHaveBeenCalledWith('funding', TARGET)
    expect(push.unwatchChain).toHaveBeenCalledWith('payout', PAYOUT_TXID)
    expect(push.watchChain).not.toHaveBeenCalled()
  })

  it('picks up swaps already in flight when the setting is switched on', async () => {
    const { push, setEnabled, active } = setup()
    active.push(view())
    setEnabled(false)
    setEnabled(true)
    await flush()
    expect(push.watchChain).toHaveBeenCalledTimes(1)
  })

  it('stops listening after teardown', async () => {
    const { push, emit, stop } = setup()
    stop()
    await emit(view())
    expect(push.watchChain).not.toHaveBeenCalled()
  })
})

describe('swapPushSettings', () => {
  const set = (patch: Record<string, unknown>) =>
    useAppStore.setState((state) => ({ settings: { ...state.settings, ...patch } }))

  it('needs both push notifications and swap alerts on', () => {
    const gate = swapPushSettings()
    set({ pushNotificationsEnabled: true, swapPushEnabled: false })
    expect(gate.isEnabled()).toBe(false)
    set({ swapPushEnabled: true })
    expect(gate.isEnabled()).toBe(true)
    set({ pushNotificationsEnabled: false })
    expect(gate.isEnabled()).toBe(false)
  })

  it('notifies only when the combined value flips, not on unrelated store changes', () => {
    set({ pushNotificationsEnabled: true, swapPushEnabled: false })
    const gate = swapPushSettings()
    const listener = vi.fn()
    const off = gate.onEnabledChange(listener)
    set({ fiatCurrency: 'EUR' })
    expect(listener).not.toHaveBeenCalled()
    set({ swapPushEnabled: true })
    expect(listener).toHaveBeenCalledTimes(1)
    set({ swapPushEnabled: true, fiatCurrency: 'USD' })
    expect(listener).toHaveBeenCalledTimes(1)
    off()
    set({ swapPushEnabled: false })
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
