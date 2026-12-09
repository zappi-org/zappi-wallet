/**
 * MainApp: activate() failure handling (blocking WalletStorageError).
 *
 * Renders the real MainApp. Mocked: bootstrap (fake registry), pre-unlock services,
 * security service, and heavy leaf screens. The unlock button of a stub LockScreen
 * drives the real applyUnlock -> activate effect.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// stable t/i18n identities: hooks list them in effect deps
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
vi.mock('@/ui/components', () => ({ ToastContainer: () => null }))
vi.mock('@/ui/screens/Settings/pages/SupportPage', () => ({ SupportPage: () => <div /> }))

import MainApp from '@/MainApp'
import { useAppStore } from '@/store'
import { TEST_IDS } from '@/ui/lib/test-ids'
import { tagStorageInitError } from '@/composition/storage-init-error'

// keep the store's default settings object when the stubbed repo "loads" them
h.settings = { ...useAppStore.getState().settings }

const storageErr = () =>
  Object.assign(new Error('closed'), {
    name: 'DatabaseClosedError',
    inner: Object.assign(new Error('Not yet support for changing primary key'), { name: 'UpgradeError' }),
  })

async function unlock(): Promise<void> {
  await waitFor(() => expect(useAppStore.getState().isInitializing).toBe(false))
  fireEvent.click(await screen.findByTestId('stub-unlock'))
}

describe('MainApp activate() failure', () => {
  beforeEach(() => {
    h.activate.mockReset()
    h.recoverAll.mockReset().mockResolvedValue(undefined)
    h.watchers.length = 0
    h.onResume.mockReset().mockResolvedValue(undefined)
    h.onPause.mockReset().mockResolvedValue(undefined)
    h.syncAll.mockReset().mockResolvedValue({ tokensReceived: 0, amountReceived: 0 })
    h.recordDbUpgradeFailed.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    useAppStore.setState({ isLocked: true })
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('storage error: blocking screen, no balance UI, no logout, counter once, Retry recovers', async () => {
    h.activate.mockRejectedValueOnce(storageErr()).mockResolvedValueOnce(undefined)
    render(<MainApp />)
    await unlock()

    expect(await screen.findByTestId('wallet-storage-error-root')).toBeTruthy()
    expect(screen.queryByTestId('home-balance')).toBeNull()
    expect(document.body.innerHTML).not.toMatch(/logout/i)
    expect(h.recoverAll).not.toHaveBeenCalled()
    expect(h.recordDbUpgradeFailed).toHaveBeenCalledTimes(1)
    expect(h.activate).toHaveBeenCalledTimes(1)

    await act(async () => {
      fireEvent.click(screen.getByTestId(TEST_IDS.walletStorageError.retry))
    })
    await waitFor(() => expect(screen.queryByTestId('wallet-storage-error-root')).toBeNull())
    expect(h.activate).toHaveBeenCalledTimes(2)
    expect(h.recordDbUpgradeFailed).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(h.recoverAll).toHaveBeenCalled())
  })

  it('non-storage error: old behaviour, no blocking screen, no counter, app continues', async () => {
    h.activate.mockRejectedValue(new Error('relay down'))
    render(<MainApp />)
    await unlock()

    await waitFor(() => expect(h.recoverAll).toHaveBeenCalled())
    expect(screen.queryByTestId('wallet-storage-error-root')).toBeNull()
    expect(h.recordDbUpgradeFailed).not.toHaveBeenCalled()
    expect(h.activate).toHaveBeenCalledTimes(1)
  })

  const tagged = (inner: unknown = storageErr()) => tagStorageInitError(inner)

  it('newer-version: tagged error whose cause chain has VersionError renders the newer-version copy', async () => {
    const versionErr = Object.assign(new Error('v'), { name: 'VersionError' })
    h.activate.mockRejectedValue(tagged(Object.assign(new Error('closed'), { name: 'DatabaseClosedError', inner: versionErr })))
    render(<MainApp />)
    await unlock()
    expect(await screen.findByText('walletStorageError.newerVersion.title')).toBeTruthy()
    expect(screen.queryByText('walletStorageError.upgradeFailed.title')).toBeNull()
  })

  it('two consecutive failures (retry fails again) count exactly once, screen stays', async () => {
    h.activate.mockRejectedValue(tagged())
    render(<MainApp />)
    await unlock()
    await screen.findByTestId(TEST_IDS.walletStorageError.root)
    await act(async () => { fireEvent.click(screen.getByTestId(TEST_IDS.walletStorageError.retry)) })
    await waitFor(() => expect(h.activate).toHaveBeenCalledTimes(2))
    await screen.findByTestId(TEST_IDS.walletStorageError.root)
    expect(h.recordDbUpgradeFailed).toHaveBeenCalledTimes(1)
  })

  it('an untagged error with a ConstraintError in its chain also blocks', async () => {
    h.activate.mockRejectedValue(
      Object.assign(new Error('ConstraintError'), { name: 'AbortError', inner: Object.assign(new Error(''), { name: 'ConstraintError' }) }),
    )
    render(<MainApp />)
    await unlock()
    expect(await screen.findByTestId(TEST_IDS.walletStorageError.root)).toBeTruthy()
    expect(h.recordDbUpgradeFailed).toHaveBeenCalledTimes(1)
  })

  it('a fetch-style AbortError does not block', async () => {
    h.activate.mockRejectedValue(Object.assign(new Error('The user aborted a request'), { name: 'AbortError' }))
    render(<MainApp />)
    await unlock()
    await waitFor(() => expect(h.recoverAll).toHaveBeenCalled())
    expect(screen.queryByTestId(TEST_IDS.walletStorageError.root)).toBeNull()
    expect(h.recordDbUpgradeFailed).not.toHaveBeenCalled()
  })

  it('anchor recovery: runs once at unlock, not again while blocked, exactly once more after a successful retry', async () => {
    h.activate.mockRejectedValueOnce(tagged()).mockResolvedValue(undefined)
    render(<MainApp />)
    await unlock()
    await screen.findByTestId(TEST_IDS.walletStorageError.root)
    await waitFor(() => expect(h.syncAll).toHaveBeenCalledTimes(1))
    expect(h.syncAll).toHaveBeenCalledTimes(1)

    await act(async () => { fireEvent.click(screen.getByTestId(TEST_IDS.walletStorageError.retry)) })
    await waitFor(() => expect(screen.queryByTestId(TEST_IDS.walletStorageError.root)).toBeNull())
    await waitFor(() => expect(h.syncAll).toHaveBeenCalledTimes(2))
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    expect(h.syncAll).toHaveBeenCalledTimes(2)
  })

  it('lock/unlock while the error is shown returns to the blocking screen; activations never overlap', async () => {
    // mimic the lifecycle memo: in-flight calls share one promise, a rejection clears it
    let inFlight: Promise<void> | null = null
    let runs = 0
    let concurrent = 0
    let maxConcurrent = 0
    h.activate.mockImplementation(() => {
      if (inFlight) return inFlight
      runs++
      concurrent++
      maxConcurrent = Math.max(maxConcurrent, concurrent)
      inFlight = new Promise<void>((_, reject) => {
        setTimeout(() => { concurrent--; inFlight = null; reject(tagged()) }, 10)
      })
      return inFlight
    })
    render(<MainApp />)
    await unlock()
    await screen.findByTestId(TEST_IDS.walletStorageError.root)

    await act(async () => { useAppStore.getState().setLocked(true) })
    fireEvent.click(await screen.findByTestId('stub-unlock'))
    expect(await screen.findByTestId(TEST_IDS.walletStorageError.root)).toBeTruthy()
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })

    expect(screen.queryByTestId('home-balance')).toBeNull()
    expect(maxConcurrent).toBe(1)
    expect(runs).toBeGreaterThanOrEqual(1)
    expect(h.recordDbUpgradeFailed).toHaveBeenCalledTimes(1)
  })

  describe('lifecycle watcher', () => {
    const latest = () => h.watchers[h.watchers.length - 1]

    it('is started synchronously, before the first activate() settles, exactly once on the success path', async () => {
      let release!: () => void
      h.activate.mockImplementation(() => new Promise<void>((r) => { release = r }))
      render(<MainApp />)
      await unlock()
      await waitFor(() => expect(h.activate).toHaveBeenCalledTimes(1))
      expect(h.watchers).toHaveLength(1)
      expect(latest().start).toHaveBeenCalledTimes(1) // activate() is still pending
      await act(async () => { release() })
      await waitFor(() => expect(h.recoverAll).toHaveBeenCalled())
      expect(h.watchers).toHaveLength(1)
      expect(latest().start).toHaveBeenCalledTimes(1)
      expect(latest().stop).not.toHaveBeenCalled()
    })

    it('while blocked: resume is ignored, pause still forwarded; after a successful retry resume works again', async () => {
      h.activate.mockRejectedValueOnce(tagged()).mockResolvedValue(undefined)
      render(<MainApp />)
      await unlock()
      await screen.findByTestId(TEST_IDS.walletStorageError.root)
      const recoverBefore = h.recoverAll.mock.calls.length

      await act(async () => { await latest().cbs.onResume() })
      expect(h.onResume).not.toHaveBeenCalled()
      expect(h.recoverAll.mock.calls.length).toBe(recoverBefore)

      await act(async () => { await latest().cbs.onPause() })
      expect(h.onPause).toHaveBeenCalledTimes(1)

      await act(async () => { fireEvent.click(screen.getByTestId(TEST_IDS.walletStorageError.retry)) })
      await waitFor(() => expect(screen.queryByTestId(TEST_IDS.walletStorageError.root)).toBeNull())
      await waitFor(() => expect(h.recoverAll.mock.calls.length).toBeGreaterThan(recoverBefore))
      // retry re-ran the effect: old watcher stopped, new one started once
      expect(h.watchers).toHaveLength(2)
      expect(h.watchers[0].stop).toHaveBeenCalledTimes(1)
      expect(latest().start).toHaveBeenCalledTimes(1)

      const recoverAfterRetry = h.recoverAll.mock.calls.length
      await act(async () => { await latest().cbs.onResume() })
      expect(h.onResume).toHaveBeenCalledTimes(1)
      expect(h.recoverAll.mock.calls.length).toBeGreaterThan(recoverAfterRetry)
    })

    it('stops the watcher on unmount', async () => {
      h.activate.mockResolvedValue(undefined)
      const { unmount } = render(<MainApp />)
      await unlock()
      await waitFor(() => expect(h.recoverAll).toHaveBeenCalled())
      unmount()
      expect(latest().stop).toHaveBeenCalledTimes(1)
    })
  })
})
