/** MainApp one-time usage-statistics prompt: only when unlocked, settings loaded and usageStats is undefined. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const i18nStub = vi.hoisted(() => ({ t: (key: string) => key, i18n: { language: 'en' } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => i18nStub,
  initReactI18next: { type: '3rdParty', init: () => {} },
}))

const h = vi.hoisted(() => ({
  activate: vi.fn(),
  recoverAll: vi.fn(),
  syncAll: vi.fn(),
  onResume: vi.fn(),
  onPause: vi.fn(),
  watchers: [] as Array<{ cbs: { onResume(): Promise<void>; onPause(): Promise<void> }; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }>,
  recordDbUpgradeFailed: vi.fn(),
  settings: {} as Record<string, unknown>,
}))

// Stable identities matter: hooks put registry members in effect deps, so every property
// access must return the same stub or the activation effect re-runs in a loop.
function deepStub(overrides: Record<string, unknown>): unknown {
  const make = (): unknown => {
    const cache = new Map<string, unknown>()
    return new Proxy(function () {}, {
      get: (_t, prop) => {
        if (prop === 'then' || typeof prop === 'symbol') return undefined
        if (!cache.has(prop)) cache.set(prop, make())
        return cache.get(prop)
      },
      apply: () => Promise.resolve(undefined),
    })
  }
  const cache = new Map<string, unknown>()
  return new Proxy(overrides, {
    get: (t, prop) => {
      if (prop in t) return t[prop as string]
      if (prop === 'then' || typeof prop === 'symbol') return undefined
      if (!cache.has(prop)) cache.set(prop, make())
      return cache.get(prop)
    },
  })
}

vi.mock('@/composition/bootstrap', () => ({
  createBootstrap: () =>
    deepStub({
      activate: h.activate,
      dispose: vi.fn(),
      refreshBalance: vi.fn(async () => {}),
      payment: { recoverAll: h.recoverAll },
      recovery: { syncAll: h.syncAll },
      diagnostics: { recordDbUpgradeFailed: h.recordDbUpgradeFailed },
      cashuModule: { initialize: vi.fn(async () => {}) },
      p2pkKeyManager: { getCurrentKey: vi.fn(async () => ({ pubkey: 'p' })) },
      onResume: h.onResume,
      onPause: h.onPause,
    }),
}))

vi.mock('@/composition/app-lifecycle.watcher', () => ({
  AppLifecycleWatcher: class {
    start = vi.fn()
    stop = vi.fn()
    constructor(public cbs: { onResume(): Promise<void>; onPause(): Promise<void> }) {
      h.watchers.push(this)
    }
  },
}))

vi.mock('@/composition/pre-unlock', () => ({
  createPreUnlockServices: () => ({
    settingsRepo: { getSettings: vi.fn(async () => structuredClone(h.settings)) },
    txRepo: { findAll: vi.fn(async () => []), deleteAll: vi.fn(), deleteOlderThan: vi.fn() },
    failedIncomingStore: { findAll: vi.fn(async () => []), cleanupNonRetryable: vi.fn(async () => 0) },
    exchangeRate: { loadCachedRates: vi.fn(async () => {}), fetchRates: vi.fn(), refreshIfStale: vi.fn(async () => {}) },
    cleanupExpiredReceiveRequests: vi.fn(async () => 0),
  }),
}))

vi.mock('@/composition/security', () => ({
  createSecurityService: () => ({
    unlock: vi.fn(async () => ({
      ok: true,
      value: { keys: { publicKey: 'pub', privateKey: 'priv' }, bip39Seed: new Uint8Array(64), migrated: false },
    })),
  }),
}))

vi.mock('@/ui/screens/Lock/LockScreen', () => ({
  LockScreen: ({ onUnlock }: { onUnlock: (p: string) => Promise<boolean> }) => (
    <button data-testid="stub-unlock" onClick={() => void onUnlock('1234')}>unlock</button>
  ),
}))
vi.mock('@/ui/screens/Home/HomeScreen', () => ({
  HomeScreen: () => <div data-testid="home-balance">balance</div>,
}))
vi.mock('@/ui/hooks/use-support-notifications', () => ({ useSupportNotifications: () => {} }))
vi.mock('@/ui/hooks/use-global-token-claim-toast', () => ({ useGlobalTokenClaimToast: () => {} }))
vi.mock('@/ui/navigation/stackflow', () => ({ AppStack: () => null }))
vi.mock('@/ui/components/layout/TabToolbar', () => ({ MainTabToolbar: () => null }))
// bc-ur's transitive cborg has no jsdom-resolvable export (same workaround as QRCodeDisplay.test)
vi.mock('@gandlaf21/bc-ur', () => ({}))
vi.mock('@/ui/components', () => ({ ToastContainer: () => null, RiskyUpdateDialog: () => null }))
vi.mock('@/registerSW', () => ({ updateSW: vi.fn() }))
vi.mock('@/ui/screens/Settings/pages/SupportPage', () => ({ SupportPage: () => <div /> }))

import MainApp from '@/MainApp'
import { useAppStore } from '@/store'

const defaults = { ...useAppStore.getState().settings }
const prompt = () => screen.queryByTestId('usage-stats-sheet')

async function unlock(): Promise<void> {
  await waitFor(() => expect(useAppStore.getState().isInitializing).toBe(false))
  fireEvent.click(await screen.findByTestId('stub-unlock'))
  await waitFor(() => expect(useAppStore.getState().isLocked).toBe(false))
}

describe('MainApp usage statistics prompt', () => {
  beforeEach(() => {
    h.activate.mockReset().mockResolvedValue(undefined)
    h.recoverAll.mockReset().mockResolvedValue(undefined)
    h.syncAll.mockReset().mockResolvedValue({ tokensReceived: 0, amountReceived: 0 })
    h.onResume.mockReset().mockResolvedValue(undefined)
    h.onPause.mockReset().mockResolvedValue(undefined)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    useAppStore.setState({ isLocked: true, settings: { ...defaults } })
    h.settings = { ...defaults }
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('stays hidden while locked, then shows once unlocked with usageStats undefined', async () => {
    render(<MainApp />)
    await screen.findByTestId('stub-unlock')
    expect(prompt()).toBeNull()
    await unlock()
    expect(await screen.findByTestId('usage-stats-sheet')).toBeTruthy()
  })

  it.each([true, false])('never shows when usageStats is %s', async (value) => {
    h.settings = { ...defaults, usageStats: value }
    render(<MainApp />)
    await unlock()
    expect(prompt()).toBeNull()
  })

  it('Escape does not dismiss or persist a value', async () => {
    render(<MainApp />)
    await unlock()
    await screen.findByTestId('usage-stats-sheet')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(prompt()).not.toBeNull()
    expect(useAppStore.getState().settings.usageStats).toBeUndefined()
  })

  it('choosing "Reject" stores false and closes the prompt', async () => {
    render(<MainApp />)
    await unlock()
    await screen.findByTestId('usage-stats-sheet')
    fireEvent.click(screen.getByText('usageStats.decline'))
    await waitFor(() => expect(prompt()).toBeNull())
    expect(useAppStore.getState().settings.usageStats).toBe(false)
  })

  it('choosing share stores true', async () => {
    render(<MainApp />)
    await unlock()
    await screen.findByTestId('usage-stats-sheet')
    fireEvent.click(screen.getByText('usageStats.accept'))
    await waitFor(() => expect(prompt()).toBeNull())
    expect(useAppStore.getState().settings.usageStats).toBe(true)
  })
})
