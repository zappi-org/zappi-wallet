import { describe, expect, it, vi } from 'vitest'
import { createEventBus } from '@/core/events/event-bus'
import { connectSwapPush, swapPushSettings, type SwapPushDeps } from '@/composition/swap-push.observer'
import { useAppStore } from '@/store'
import type { ChainWatchSpec } from '@/adapters/runtime/web-push.adapter'
import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'
import type { SwapPushMode } from '@/core/types/wallet'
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

function setup(initial: SwapPushMode = 'chain', over: Partial<SwapPushDeps> = {}) {
  const eventBus = createEventBus()
  const push = createPushGatewayMock()
  let level: SwapPushMode = initial
  const listeners = new Set<() => void>()
  const active: SwapOutView[] = []
  const deps: SwapPushDeps = {
    eventBus,
    swapOut: { listActive: async () => active },
    push,
    mode: () => level,
    onModeChange: (listener) => {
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
    await flush()
  }
  const specs = () => (push.watchChain as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0] as ChainWatchSpec)
  return {
    push,
    emit,
    stop,
    active,
    specs,
    kind: (k: string) => specs().filter((x) => x.kind === k),
    setMode: async (next: SwapPushMode) => {
      level = next
      for (const l of listeners) l()
      await flush()
    },
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))
const SEC = Math.floor(NOW / 1000)

describe('swap push observer: off', () => {
  it('does nothing', async () => {
    const { push, emit } = setup('off')
    await emit(view())
    expect(push.watchChain).not.toHaveBeenCalled()
  })
})

describe('swap push observer: reminder level', () => {
  it('registers two reminders and never anything about the chain', async () => {
    const { emit, specs } = setup('reminder')
    await emit(view())
    expect(specs().map((x) => x.kind)).toEqual(['reminder', 'reminder'])
    for (const spec of specs()) {
      expect(spec.target).toMatch(/^[0-9a-f]{64}$/)
      expect(spec.target).not.toBe(TARGET)
      expect(Object.keys(spec.stages)).toEqual(['due'])
      expect(spec.stages.due!.tag).toBe('zappi-swap')
    }
  })

  it('schedules one shortly after the start and one ahead of the deadline', async () => {
    const { kind, emit } = setup('reminder')
    await emit(view())
    const [start, deadline] = kind('reminder')
    expect(start.notifyAt).toBe(SEC + 15 * 60)
    expect(start.stages.due!.title).toBe('t:push.swapReminderStart')
    expect(deadline.notifyAt).toBe(SEC + 8 * 3600 - 2 * 3600)
    expect(deadline.stages.due!.title).toBe('t:push.swapReminderDeadline')
    // The watch outlives the due time so a late poll still fires it.
    expect(start.expiresAt).toBeGreaterThan(start.notifyAt!)
    expect(start.target).not.toBe(deadline.target)
  })

  it('skips a reminder whose time has already passed', async () => {
    const { kind, emit } = setup('reminder')
    await emit(view({ dispatchedAt: NOW - 3_600_000 }))
    expect(kind('reminder')).toHaveLength(1)
    expect(kind('reminder')[0].stages.due!.label).toBe('ZAPPI_SWAP_REMINDER_DEADLINE')
  })

  it('does not reuse targets across swaps', async () => {
    const { kind, emit } = setup('reminder')
    await emit(view({ id: 'p1' }))
    await emit(view({ id: 'p2' }))
    expect(new Set(kind('reminder').map((x) => x.target)).size).toBe(4)
  })

  it('registers once, not on every progress update', async () => {
    const { push, emit } = setup('reminder')
    await emit(view())
    await emit(view({ stage: 'funded', fundingTxId: 't', fundingConfirmations: 0 }))
    expect(push.watchChain).toHaveBeenCalledTimes(2)
  })

  it('drops its reminders when the swap ends', async () => {
    const { push, emit, kind } = setup('reminder')
    await emit(view())
    const targets = kind('reminder').map((x) => x.target)
    await emit(view({ stage: 'completed' }))
    await flush()
    for (const target of targets) expect(push.unwatchChain).toHaveBeenCalledWith('reminder', target)
  })
})

describe('swap push observer: chain level', () => {
  it('adds the funding watch to the reminders', async () => {
    const { emit, kind } = setup('chain')
    await emit(view())
    expect(kind('reminder')).toHaveLength(2)
    expect(kind('funding')).toHaveLength(1)
  })

  it('watches the funding of a paying swap with both stages and the swap tag', async () => {
    const { emit, kind } = setup('chain')
    await emit(view())
    const spec = kind('funding')[0]
    expect(spec.target).toBe(TARGET)
    // The swap deadline plus an hour of margin, in seconds.
    expect(spec.expiresAt).toBe(SEC + 8 * 3600 + 3600)
    expect(Object.keys(spec.stages).sort()).toEqual(['confirmed', 'pending'])
    expect(spec.stages.pending!.tag).toBe('zappi-swap')
    expect(spec.stages.pending!.title).toBe('t:push.swapFundingSeen')
    expect(spec.stages.confirmed!.title).toBe('t:push.swapFundingConfirmed')
    expect(spec.stages.pending!.label).not.toBe(spec.stages.confirmed!.label)
  })

  it('caps the funding watch at seven days', async () => {
    const { emit, kind } = setup('chain')
    await emit(view({ deadline: { blockHeight: 1, estimatedAt: NOW + 30 * 86_400_000 } }))
    expect(kind('funding')[0].expiresAt).toBe(SEC + 7 * 86_400)
  })

  it('skips swaps with no funding target and stages that need no watch', async () => {
    const { push, emit, kind } = setup('chain')
    await emit(view({ fundingTarget: null }))
    expect(kind('funding')).toHaveLength(0)
    await emit(view({ id: 'q', stage: 'quoted', phase: 'preparing' }))
    expect(push.watchChain).toHaveBeenCalledTimes(2) // only the first swap's reminders
  })

  it('retries on the next update when the registration failed', async () => {
    const { push, emit, kind } = setup('chain')
    ;(push.watchChain as ReturnType<typeof vi.fn>).mockResolvedValue(false)
    await emit(view())
    await flush()
    await emit(view({ updatedAt: NOW + 1 }))
    expect(kind('funding')).toHaveLength(2)
  })

  it('moves from the funding watch to the payout watch once sweeping', async () => {
    const { push, emit, kind } = setup('chain')
    await emit(view({ stage: 'sweeping', phase: 'awaiting_confirmation', payoutTxId: PAYOUT_TXID, fundingTxId: 't' }))
    await flush()
    expect(push.unwatchChain).toHaveBeenCalledWith('funding', TARGET)
    const spec = kind('payout')[0]
    expect(spec.target).toBe(PAYOUT_TXID)
    expect(Object.keys(spec.stages)).toEqual(['confirmed'])
    expect(spec.stages.confirmed!.title).toBe('t:push.swapPayoutConfirmed')
    expect(kind('reminder')).toHaveLength(0)
  })

  it('does not watch the payout at the reminder level', async () => {
    const { emit, kind } = setup('reminder')
    await emit(view({ stage: 'sweeping', phase: 'awaiting_confirmation', payoutTxId: PAYOUT_TXID }))
    expect(kind('payout')).toHaveLength(0)
  })

  it.each(['completed', 'refunded', 'aborted'] as const)('stops watching when the swap is %s', async (stage) => {
    const { push, emit } = setup('chain')
    await emit(view({ stage, payoutTxId: PAYOUT_TXID }))
    await flush()
    expect(push.unwatchChain).toHaveBeenCalledWith('funding', TARGET)
    expect(push.unwatchChain).toHaveBeenCalledWith('payout', PAYOUT_TXID)
    expect(push.watchChain).not.toHaveBeenCalled()
  })
})

describe('swap push observer: changing the setting', () => {
  it('picks up swaps already in flight when switched on', async () => {
    const { setMode, active, kind } = setup('off')
    active.push(view())
    await setMode('reminder')
    expect(kind('reminder')).toHaveLength(2)
    expect(kind('funding')).toHaveLength(0)
  })

  it('adds the chain watch when raised from reminder to chain', async () => {
    const { setMode, active, emit, kind } = setup('reminder')
    active.push(view())
    await emit(view())
    await setMode('chain')
    expect(kind('funding')).toHaveLength(1)
    expect(kind('reminder')).toHaveLength(2) // not registered twice
  })

  it('takes back the chain watch but keeps reminders when lowered to reminder', async () => {
    const { push, setMode, emit, kind } = setup('chain')
    await emit(view())
    await setMode('reminder')
    expect(push.unwatchChain).toHaveBeenCalledTimes(1)
    expect(push.unwatchChain).toHaveBeenCalledWith('funding', TARGET)
    expect(kind('reminder')).toHaveLength(2)
  })

  it('takes everything back when switched off', async () => {
    const { push, setMode, emit } = setup('chain')
    await emit(view())
    await setMode('off')
    expect(push.unwatchChain).toHaveBeenCalledTimes(3)
  })

  it('stops listening after teardown', async () => {
    const { push, emit, stop } = setup('chain')
    stop()
    await emit(view())
    expect(push.watchChain).not.toHaveBeenCalled()
  })
})

describe('swapPushSettings', () => {
  const set = (patch: Record<string, unknown>) =>
    useAppStore.setState((state) => ({ settings: { ...state.settings, ...patch } }))

  it('follows the swap setting alone, whether or not the other push alerts are on', () => {
    const gate = swapPushSettings()
    set({ pushNotificationsEnabled: false, swapPushMode: 'chain' })
    expect(gate.mode()).toBe('chain')
    set({ pushNotificationsEnabled: true, swapPushMode: 'reminder' })
    expect(gate.mode()).toBe('reminder')
    set({ swapPushMode: 'off' })
    expect(gate.mode()).toBe('off')
  })

  it('notifies only when the effective level changes, not on unrelated store changes', () => {
    set({ pushNotificationsEnabled: true, swapPushMode: 'off' })
    const gate = swapPushSettings()
    const listener = vi.fn()
    const off = gate.onModeChange(listener)
    set({ fiatCurrency: 'EUR' })
    expect(listener).not.toHaveBeenCalled()
    set({ swapPushMode: 'reminder' })
    expect(listener).toHaveBeenCalledTimes(1)
    set({ swapPushMode: 'reminder', fiatCurrency: 'USD' })
    expect(listener).toHaveBeenCalledTimes(1)
    off()
    set({ swapPushMode: 'chain' })
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
