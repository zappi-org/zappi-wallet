import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { StrictMode, useEffect, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServiceContext } from '@/ui/hooks/service-context-value'
import { usageErrorCode, useUsageFlow } from '@/ui/hooks/use-usage-flow'
import {
  USAGE_ERROR_CODES,
  USAGE_FLOW_STEPS,
  USAGE_FLOWS,
  USAGE_OUTCOMES,
  isSecurityErrorCode,
  isUsageStep,
  type UsageFlow,
  type UsageStep,
} from '@/core/constants/usage-stats-allowlist'
import type { UsageStatsUseCase } from '@/core/ports/driving/usage-stats.usecase'
import type { ServiceRegistry } from '@/core/ports/driving/service-registry'
import { MintConnectionError } from '@/core/errors'
import { createUsageStatsService } from '@/core/services/usage-stats.service'
import { useAppStore } from '@/store'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }))
vi.mock('@/ui/components/common/NumericKeypad', () => ({
  NumericKeypad: ({ onKeyPress }: { onKeyPress: (k: string) => void }) => (
    <button data-testid="type-pin" onClick={() => '123456'.split('').forEach(onKeyPress)}>pin</button>
  ),
}))

import { OnboardingScreen } from '@/ui/screens/Onboarding/OnboardingScreen'

function mockUsage() {
  const calls: unknown[][] = []
  const rec = (name: string) => vi.fn((...args: unknown[]) => { calls.push([name, ...args]) })
  const usage = {
    startFlow: rec('startFlow'), setStep: rec('setStep'), finishFlow: rec('finishFlow'), flush: vi.fn(), sync: vi.fn(),
  } as unknown as UsageStatsUseCase
  return { usage, calls }
}

function wrapper(usage: UsageStatsUseCase | undefined, strict = false) {
  const registry = usage ? ({ usageStats: usage } as unknown as ServiceRegistry) : null
  return function W({ children }: { children: ReactNode }) {
    const tree = <ServiceContext.Provider value={registry}>{children}</ServiceContext.Provider>
    return strict ? <StrictMode>{tree}</StrictMode> : tree
  }
}

afterEach(cleanup)

describe('useUsageFlow', () => {
  it.each(USAGE_FLOWS)('%s: start, steps, ok', (flow) => {
    const { usage, calls } = mockUsage()
    const { result } = renderHook(() => useUsageFlow(flow), { wrapper: wrapper(usage) })
    const steps = USAGE_FLOW_STEPS[flow] as readonly UsageStep[]
    result.current.start()
    for (const s of steps) result.current.step(s)
    result.current.ok()
    expect(calls).toEqual([
      ['startFlow', flow],
      ...steps.map((s) => ['setStep', flow, s]),
      ['finishFlow', flow, 'ok'],
    ])
  })

  it('fails with the typed code of a domain error', () => {
    const { usage, calls } = mockUsage()
    const { result } = renderHook(() => useUsageFlow('send'), { wrapper: wrapper(usage) })
    result.current.start()
    result.current.step('sending')
    result.current.fail(new MintConnectionError('https://secret.example/mint'))
    expect(calls.at(-1)).toEqual(['finishFlow', 'send', 'fail', 'MINT_CONNECTION'])
    expect(JSON.stringify(calls)).not.toContain('secret.example')
  })

  it('fails without a code for untyped errors, free text and nothing', () => {
    for (const err of [new Error('MINT_CONNECTION'), 'MINT_CONNECTION', { message: 'x' }, null, undefined, { code: 'NOT_A_CODE' }]) {
      const { usage, calls } = mockUsage()
      const { result } = renderHook(() => useUsageFlow('receive'), { wrapper: wrapper(usage) })
      result.current.fail(err)
      expect(calls).toEqual([['finishFlow', 'receive', 'fail', undefined]])
    }
  })

  it('does not read security codes as usage codes', () => {
    expect(usageErrorCode({ code: 'UNLOCK_FAILED' })).toBeUndefined()
    expect(usageErrorCode({ code: 'TIMEOUT' })).toBe('TIMEOUT')
  })

  it('a retry after a failure reopens the attempt at the last step', () => {
    const { usage, calls } = mockUsage()
    const { result } = renderHook(() => useUsageFlow('swap_out'), { wrapper: wrapper(usage) })
    result.current.start()
    result.current.step('confirm')
    result.current.fail()
    result.current.resume()
    result.current.resume() // already open: no-op
    expect(calls).toEqual([
      ['startFlow', 'swap_out'], ['setStep', 'swap_out', 'confirm'], ['finishFlow', 'swap_out', 'fail', undefined],
      ['startFlow', 'swap_out'], ['setStep', 'swap_out', 'confirm'],
    ])
  })

  it('start is idempotent per mounted component, so StrictMode double effects add no attempt', () => {
    const { usage, calls } = mockUsage()
    function Probe() {
      const u = useUsageFlow('add_mint')
      u.start()
      return null
    }
    render(<Probe />, { wrapper: wrapper(usage, true) })
    expect(calls.filter((c) => c[0] === 'startFlow')).toHaveLength(1)
  })

  it('is safe without a registry and with a throwing collector', () => {
    const { result } = renderHook(() => useUsageFlow('send'), { wrapper: wrapper(undefined) })
    expect(() => { result.current.start(); result.current.step('amount'); result.current.fail(new Error('x')); result.current.resume(); result.current.ok() }).not.toThrow()
    const boom = { startFlow() { throw new Error('x') }, setStep() { throw new Error('x') }, finishFlow() { throw new Error('x') } } as unknown as UsageStatsUseCase
    const r2 = renderHook(() => useUsageFlow('send'), { wrapper: wrapper(boom) })
    expect(() => { r2.result.current.start(); r2.result.current.step('amount'); r2.result.current.ok() }).not.toThrow()
    const r3 = renderHook(() => useUsageFlow('send'))
    expect(() => r3.result.current.start()).not.toThrow()
  })

  it('every call carries only allowlisted values', () => {
    const { usage, calls } = mockUsage()
    const { result } = renderHook(() => useUsageFlow('send'), { wrapper: wrapper(usage) })
    result.current.start()
    result.current.step('confirm')
    result.current.fail(new MintConnectionError('x'))
    result.current.ok()
    for (const [name, flow, a, b] of calls as [string, UsageFlow, string?, string?][]) {
      expect(USAGE_FLOWS).toContain(flow)
      if (name === 'setStep') expect(isUsageStep(flow, a)).toBe(true)
      if (name === 'finishFlow') {
        expect(USAGE_OUTCOMES).toContain(a)
        if (b !== undefined) {
          expect(USAGE_ERROR_CODES).toContain(b)
          expect(isSecurityErrorCode(b)).toBe(false)
        }
      }
    }
    expect(calls.every((c) => c.length <= 4)).toBe(true)
  })
})

describe('abandon on unmount', () => {
  const tick = () => new Promise((r) => setTimeout(r, 10))

  it('an unmount with an open attempt closes it once as abandon', async () => {
    const { usage, calls } = mockUsage()
    const { result, unmount } = renderHook(() => useUsageFlow('send'), { wrapper: wrapper(usage) })
    result.current.start(); result.current.step('confirm')
    unmount()
    await tick()
    expect(calls.filter((c) => c[0] === 'finishFlow')).toEqual([['finishFlow', 'send', 'abandon']])
  })

  it('no abandon after ok or fail, or when nothing was started', async () => {
    for (const end of ['ok', 'fail'] as const) {
      const { usage, calls } = mockUsage()
      const { result, unmount } = renderHook(() => useUsageFlow('receive'), { wrapper: wrapper(usage) })
      result.current.start(); result.current.step('amount'); result.current[end]()
      unmount(); await tick()
      expect(calls.filter((c) => c[0] === 'finishFlow')).toHaveLength(1)
    }
    const { usage, calls } = mockUsage()
    renderHook(() => useUsageFlow('add_mint'), { wrapper: wrapper(usage) }).unmount()
    await tick()
    expect(calls).toEqual([])
  })

  it('StrictMode double mount does not abandon; the real unmount does, once', async () => {
    const { usage, calls } = mockUsage()
    function Probe() {
      const u = useUsageFlow('swap_out')
      useEffect(() => { u.start(); u.step('provider') }, [u])
      return null
    }
    const { unmount } = render(<Probe />, { wrapper: wrapper(usage, true) })
    await tick()
    expect(calls.filter((c) => c[0] === 'finishFlow')).toEqual([])
    expect(calls.filter((c) => c[0] === 'startFlow')).toHaveLength(1)
    unmount()
    await tick()
    expect(calls.filter((c) => c[0] === 'finishFlow')).toEqual([['finishFlow', 'swap_out', 'abandon']])
  })

  it('a flow reopened after an abandon is a new attempt', async () => {
    const { usage, calls } = mockUsage()
    for (let i = 0; i < 2; i++) {
      const { result, unmount } = renderHook(() => useUsageFlow('send'), { wrapper: wrapper(usage) })
      result.current.start(); result.current.step('amount')
      unmount(); await tick()
    }
    expect(calls.filter((c) => c[0] === 'startFlow')).toHaveLength(2)
    expect(calls.filter((c) => c[0] === 'finishFlow')).toHaveLength(2)
  })

  it('OnboardingScreen unmounted mid-flow after consent records one abandon with its step', async () => {
    const { usage, calls } = mockUsage()
    useAppStore.setState({ settings: { ...useAppStore.getState().settings, usageStats: true } })
    const { unmount } = render(<OnboardingScreen onComplete={async () => true} onGenerateMnemonic={() => 'a b c'} usageStats={usage} />)
    fireEvent.click(screen.getByText('onboarding.createWallet'))
    unmount()
    await tick()
    expect(calls.slice(-2)).toEqual([['setStep', 'onboarding', 'mnemonic'], ['finishFlow', 'onboarding', 'abandon']])
  })
})

describe('OnboardingScreen usage flow (consent first, shared collector)', () => {
  const setting = (v: boolean | undefined) =>
    useAppStore.setState({ settings: { ...useAppStore.getState().settings, usageStats: v } })

  /** Real collector service (gated by the store) wrapped to record what the hook forwards. */
  function realCollector() {
    const sent: string[] = []
    const service = createUsageStatsService({
      transport: { send: (body: string) => { sent.push(body) } },
      isEnabled: () => useAppStore.getState().settings.usageStats === true,
      app: () => ({ version: '1.0.0', channel: 'nightly', platform: 'desktop', standalone: false }),
      now: () => 0,
    })
    const calls: unknown[][] = []
    const wrap = <K extends 'startFlow' | 'setStep' | 'finishFlow'>(k: K) =>
      (...args: unknown[]) => { calls.push([k, ...args]); (service[k] as (...a: unknown[]) => void)(...args) }
    const usage = {
      startFlow: wrap('startFlow'), setStep: wrap('setStep'), finishFlow: wrap('finishFlow'),
      flush: service.flush, sync: service.sync,
    } as UsageStatsUseCase
    return { usage, calls, sent }
  }

  const save = async (v: boolean) => { setting(v) }

  async function walk(onComplete: () => Promise<boolean>, usage: UsageStatsUseCase) {
    render(<OnboardingScreen onComplete={onComplete} onGenerateMnemonic={() => 'a b c'} onSaveUsageStats={save} usageStats={usage} />)
    return {
      tapCreate: () => fireEvent.click(screen.getByText('onboarding.createWallet')),
      agree: () => fireEvent.click(screen.getByText('usageStats.accept')),
      reject: () => fireEvent.click(screen.getByText('usageStats.decline')),
      /** From the mnemonic screen to the second PIN entry. */
      toPinConfirm: async () => {
        fireEvent.click(await screen.findByRole('checkbox'))
        fireEvent.click(screen.getByText('onboarding.recordComplete'))
        fireEvent.click(screen.getByTestId('type-pin'))
        await screen.findByText('onboarding.reenterPin', {}, { timeout: 4000 })
      },
      submit: () => fireEvent.click(screen.getByTestId('type-pin')),
    }
  }

  beforeEach(() => {
    setting(undefined)
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload: vi.fn() } })
  })

  it('Agree at Create: nothing before consent, then mnemonic (not welcome) through recovering and ok', async () => {
    const { usage, calls, sent } = realCollector()
    const ui = await walk(async () => true, usage)
    expect(calls).toEqual([]) // welcome, no sheet yet
    ui.tapCreate()
    expect(calls).toEqual([]) // sheet open: nothing forwarded, nothing buffered
    ui.agree()
    await waitFor(() => expect(calls).toEqual([['startFlow', 'onboarding'], ['setStep', 'onboarding', 'mnemonic']]))
    await ui.toPinConfirm()
    ui.submit()
    await waitFor(() => expect(calls.at(-1)).toEqual(['finishFlow', 'onboarding', 'ok']))
    expect(calls).toEqual([
      ['startFlow', 'onboarding'],
      ['setStep', 'onboarding', 'mnemonic'],
      ['setStep', 'onboarding', 'pin'],
      ['setStep', 'onboarding', 'pin-confirm'],
      ['setStep', 'onboarding', 'recovering'],
      ['finishFlow', 'onboarding', 'ok'],
    ])
    usage.flush('pagehide')
    expect(sent).toHaveLength(1)
    expect(JSON.parse(sent[0]).events).toEqual([{ flow: 'onboarding', step: 'recovering', outcome: 'ok', duration: '<3s' }])
  })

  it('Agree then leaving on mnemonic records exactly one abandon at mnemonic', async () => {
    const { usage, calls, sent } = realCollector()
    const { unmount } = render(<OnboardingScreen onComplete={async () => true} onGenerateMnemonic={() => 'a b c'} onSaveUsageStats={save} usageStats={usage} />)
    fireEvent.click(screen.getByText('onboarding.createWallet'))
    fireEvent.click(screen.getByText('usageStats.accept'))
    await waitFor(() => expect(calls).toHaveLength(2))
    unmount()
    await waitFor(() => expect(calls.at(-1)).toEqual(['finishFlow', 'onboarding', 'abandon']))
    usage.flush('hidden')
    expect(JSON.parse(sent[0]).events.map((e: { step: string; outcome: string }) => [e.step, e.outcome])).toEqual([['mnemonic', 'abandon']])
    expect(sent).toHaveLength(1)
  })

  it('Reject records nothing', async () => {
    const { usage, calls, sent } = realCollector()
    const ui = await walk(async () => true, usage)
    ui.tapCreate()
    ui.reject()
    await ui.toPinConfirm()
    ui.submit()
    await waitFor(() => expect(window.location.reload).toHaveBeenCalled())
    usage.flush('pagehide')
    expect(calls).toEqual([])
    expect(sent).toEqual([])
  })

  it('a failed creation after consent finishes with fail and no code', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { usage, calls } = realCollector()
    const ui = await walk(async () => false, usage)
    ui.tapCreate()
    ui.agree()
    await ui.toPinConfirm()
    ui.submit()
    await screen.findByText('onboarding.walletSetupFailed', {}, { timeout: 4000 })
    expect(calls.slice(-2)).toEqual([
      ['setStep', 'onboarding', 'recovering'],
      ['finishFlow', 'onboarding', 'fail', undefined],
    ])
  })

  it('existing-user path: a registry collector is used when no prop is given (store already opted in)', async () => {
    setting(true)
    const { usage, calls } = mockUsage()
    render(
      <ServiceContext.Provider value={{ usageStats: usage } as unknown as ServiceRegistry}>
        <OnboardingScreen onComplete={async () => true} onGenerateMnemonic={() => 'a b c'} />
      </ServiceContext.Provider>,
    )
    await waitFor(() => expect(calls).toEqual([['startFlow', 'onboarding'], ['setStep', 'onboarding', 'welcome']]))
  })

  it('works with no collector at all', async () => {
    setting(true)
    render(<OnboardingScreen onComplete={async () => true} onGenerateMnemonic={() => 'a b c'} />)
    fireEvent.click(screen.getByText('onboarding.createWallet'))
    expect(await screen.findByRole('checkbox')).toBeTruthy()
  })
})

describe('shared collector singleton', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules() })

  it('getUsageStats returns one instance and registers lifecycle listeners once', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_USAGE_STATS_ENDPOINT', '/api/stats')
    const addDoc = vi.spyOn(document, 'addEventListener')
    const addWin = vi.spyOn(window, 'addEventListener')
    const { getUsageStats } = await import('@/composition/usage-stats')
    const a = getUsageStats()
    const b = getUsageStats() // what bootstrap does later
    expect(a).toBe(b)
    expect(addDoc.mock.calls.filter((c) => c[0] === 'visibilitychange')).toHaveLength(1)
    expect(addWin.mock.calls.filter((c) => (c[0] as string) === 'pagehide')).toHaveLength(1)
    addDoc.mockRestore(); addWin.mockRestore()
  })

  it('without an endpoint it is a no-op singleton with no listeners', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_USAGE_STATS_ENDPOINT', '')
    const addDoc = vi.spyOn(document, 'addEventListener')
    const { getUsageStats } = await import('@/composition/usage-stats')
    expect(getUsageStats()).toBe(getUsageStats())
    expect(addDoc.mock.calls.filter((c) => c[0] === 'visibilitychange')).toHaveLength(0)
    addDoc.mockRestore()
  })
})
