/**
 * wipeAccountData — the logout full-wipe contract.
 *
 * Pinned:
 * - Ordering contract: cross-tab stop signal (⓪) → stop writers (①) → coco DB (②)
 *   → zappi DB clear-first (③) → mnemonic is the last destructive step (④) →
 *   localStorage (⑤) → re-broadcast (⑥) → store reset (⑦)
 * - Mnemonic-last invariant: if ②③ fail, the wallet record must survive so
 *   verifyPassword retry stays possible. The reverse order leaves a half state:
 *   mnemonic gone + plaintext proofs left + retry impossible + onboarding inherited.
 * - Data wipe proceeds fully even with no registry (before bootstrap).
 * - Failure in a data-wipe step (②③㉠④) surfaces via throw (no faking success).
 * - db.delete() is best-effort: even if it blocks/fails the data is already
 *   cleared at ㉠, so proceed.
 * - localStorage: delete account data only; keep device defenses/preferences
 *   (lockout·invite·language·ks).
 *
 * DB·coco·broadcast are mocked at the boundary; the localStorage adapter and
 * store are real.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { bindWipeAccount, wipeAccountData, type WipeAccountDeps } from '@/composition/logout'
import { useAppStore } from '@/store'
import { Ok } from '@/core/domain/result'
import type { SecurityUseCase } from '@/core/ports/driving/security.usecase'
import { useSecurityHandlers } from '@/ui/hooks/use-security-handlers'

const {
  deleteCocoDataMock,
  broadcastSyncMock,
  deleteGraceDatabaseMock,
  dbHolder,
  countActivePayoutsMock,
  clearPayoutsMock,
  deletePayoutDatabaseMock,
} = vi.hoisted(() => ({
  deleteCocoDataMock: vi.fn(),
  broadcastSyncMock: vi.fn(),
  deleteGraceDatabaseMock: vi.fn(),
  countActivePayoutsMock: vi.fn(),
  clearPayoutsMock: vi.fn(),
  deletePayoutDatabaseMock: vi.fn(),
  dbHolder: {
    db: null as unknown as { tables: Array<{ clear: () => Promise<void> }>; delete: () => Promise<void> },
  },
}))

vi.mock('@/modules/cashu', () => ({ deleteCocoData: deleteCocoDataMock }))
vi.mock('@/utils/cross-tab-sync', () => ({ broadcastSync: broadcastSyncMock }))
vi.mock('@/adapters/storage/dexie/schema', () => ({ getDatabase: () => dbHolder.db }))
vi.mock('@/adapters/storage/legacy-grace-cleanup', () => ({ deleteLegacyGraceDatabase: deleteGraceDatabaseMock }))
vi.mock('@/adapters/storage/dexie/dexie-swap-out.store', () => ({
  countActiveSwapOuts: countActivePayoutsMock,
  clearSwapOuts: clearPayoutsMock,
  deleteSwapOutDatabase: deletePayoutDatabaseMock,
}))

function makeDb(over?: { failClear?: boolean; deleteImpl?: () => Promise<void> }) {
  const tables = [
    { clear: vi.fn().mockResolvedValue(undefined) },
    {
      clear: over?.failClear
        ? vi.fn().mockRejectedValue(new Error('clear failed'))
        : vi.fn().mockResolvedValue(undefined),
    },
  ]
  const db = { tables, delete: vi.fn(over?.deleteImpl ?? (() => Promise.resolve())) }
  dbHolder.db = db
  return db
}

function makeDeps() {
  return {
    security: { deleteWallet: vi.fn<() => Promise<void>>().mockResolvedValue(undefined) },
    registry: {
      support: { destroy: vi.fn<() => Promise<void>>().mockResolvedValue(undefined) },
      dispose: vi.fn<() => void>(),
    },
    removePasskey: vi.fn<() => void>(),
  } satisfies WipeAccountDeps
}

function orderOf(fn: { mock: { invocationCallOrder: number[] } }, nth = 0): number {
  return fn.mock.invocationCallOrder[nth]
}

describe('wipeAccountData', () => {
  beforeEach(() => {
    deleteCocoDataMock.mockReset().mockResolvedValue(undefined)
    broadcastSyncMock.mockReset()
    deleteGraceDatabaseMock.mockReset().mockResolvedValue(undefined)
    countActivePayoutsMock.mockReset().mockResolvedValue(0)
    clearPayoutsMock.mockReset().mockResolvedValue(undefined)
    deletePayoutDatabaseMock.mockReset().mockResolvedValue(undefined)
    localStorage.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('ordering contract: early broadcast → stop → coco → zappi clear → delete → mnemonic → localStorage → re-broadcast → reset', async () => {
    const db = makeDb()
    const deps = makeDeps()
    const resetAllSpy = vi.spyOn(useAppStore.getState(), 'resetAll')

    try {
      await wipeAccountData(deps)

      // Grace DB is destroyed before every other step — the PIN-free mnemonic copy
      // is the most sensitive artifact, so it goes first.
      expect(orderOf(deleteGraceDatabaseMock)).toBeLessThan(orderOf(broadcastSyncMock, 0))
      // ⓪ Early broadcast precedes every step — blocks the cross-tab revive-write window
      expect(orderOf(broadcastSyncMock, 0)).toBeLessThan(orderOf(deps.registry.support.destroy))
      expect(orderOf(deps.registry.support.destroy)).toBeLessThan(orderOf(deps.registry.dispose))
      expect(orderOf(deps.registry.dispose)).toBeLessThan(orderOf(deleteCocoDataMock))
      expect(orderOf(deleteCocoDataMock)).toBeLessThan(orderOf(db.tables[0].clear))
      expect(orderOf(db.tables[0].clear)).toBeLessThan(orderOf(db.delete))
      // Mnemonic-last invariant: the wallet record is deleted after all data is wiped
      expect(orderOf(db.delete)).toBeLessThan(orderOf(deps.security.deleteWallet))
      expect(orderOf(deps.security.deleteWallet)).toBeLessThan(orderOf(deps.removePasskey))
      expect(orderOf(deps.removePasskey)).toBeLessThan(orderOf(broadcastSyncMock, 1))
      expect(orderOf(broadcastSyncMock, 1)).toBeLessThan(orderOf(resetAllSpy))

      // Grace DB is deleted twice: the mandatory first step AND a best-effort finally
      // re-delete that is the very last thing to run (after the store reset).
      expect(deleteGraceDatabaseMock).toHaveBeenCalledTimes(2)
      expect(orderOf(deleteGraceDatabaseMock, 1)).toBeGreaterThan(orderOf(resetAllSpy))

      expect(broadcastSyncMock).toHaveBeenCalledTimes(2)
      expect(broadcastSyncMock).toHaveBeenNthCalledWith(1, 'logout')
      expect(broadcastSyncMock).toHaveBeenNthCalledWith(2, 'logout')
    } finally {
      resetAllSpy.mockRestore()
    }
  })

  it('refuses to wipe while an on-chain payout is active', async () => {
    const db = makeDb()
    const deps = makeDeps()
    countActivePayoutsMock.mockResolvedValue(2)

    await expect(wipeAccountData(deps)).rejects.toMatchObject({
      code: 'SWAP_OUT_ACTIVE',
      isRetryable: false,
    })
    expect(deleteGraceDatabaseMock).not.toHaveBeenCalled()
    expect(broadcastSyncMock).not.toHaveBeenCalled()
    expect(deleteCocoDataMock).not.toHaveBeenCalled()
    expect(db.tables[0].clear).not.toHaveBeenCalled()
    expect(deletePayoutDatabaseMock).not.toHaveBeenCalled()
    expect(deps.security.deleteWallet).not.toHaveBeenCalled()
  })

  it('wipes when the caller explicitly allows active payouts', async () => {
    makeDb()
    countActivePayoutsMock.mockResolvedValue(2)
    await wipeAccountData({ ...makeDeps(), allowActiveSwapOuts: true })
    expect(deleteCocoDataMock).toHaveBeenCalled()
    expect(deletePayoutDatabaseMock).toHaveBeenCalled()
  })

  it('clears the payout table before deleting the database', async () => {
    makeDb()
    await wipeAccountData(makeDeps())
    expect(clearPayoutsMock).toHaveBeenCalledTimes(1)
    expect(deletePayoutDatabaseMock).toHaveBeenCalledTimes(1)
    expect(clearPayoutsMock.mock.invocationCallOrder[0]).toBeLessThan(
      deletePayoutDatabaseMock.mock.invocationCallOrder[0],
    )
  })

  it('deletes the payout database best-effort even when the delete fails', async () => {
    const db = makeDb()
    deletePayoutDatabaseMock.mockRejectedValue(new Error('payout delete failed'))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await wipeAccountData(makeDeps())
      expect(deletePayoutDatabaseMock).toHaveBeenCalled()
      expect(deleteCocoDataMock).toHaveBeenCalled()
      for (const table of db.tables) expect(table.clear).toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('fails closed when the payout count cannot be read', async () => {
    const db = makeDb()
    const deps = makeDeps()
    countActivePayoutsMock.mockRejectedValue(new Error('db blocked'))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await expect(wipeAccountData(deps)).rejects.toMatchObject({
        code: 'SWAP_OUT_ACTIVE',
      })
      expect(deleteGraceDatabaseMock).not.toHaveBeenCalled()
      expect(deleteCocoDataMock).not.toHaveBeenCalled()
      expect(db.tables[0].clear).not.toHaveBeenCalled()
      expect(deps.security.deleteWallet).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('skips the count entirely when active payouts are allowed', async () => {
    makeDb()
    countActivePayoutsMock.mockRejectedValue(new Error('must not be called'))
    await wipeAccountData({ ...makeDeps(), allowActiveSwapOuts: true })
    expect(countActivePayoutsMock).not.toHaveBeenCalled()
    expect(clearPayoutsMock).toHaveBeenCalled()
    expect(deletePayoutDatabaseMock).toHaveBeenCalled()
  })

  it('wipes everything including coco DB even without a registry (before bootstrap)', async () => {
    const db = makeDb()
    const deps = { ...makeDeps(), registry: null }

    await wipeAccountData(deps)

    expect(deleteCocoDataMock).toHaveBeenCalled()
    for (const table of db.tables) expect(table.clear).toHaveBeenCalled()
    expect(deps.security.deleteWallet).toHaveBeenCalled()
    expect(deps.removePasskey).toHaveBeenCalled()
    expect(broadcastSyncMock).toHaveBeenCalledTimes(2)
  })

  it('grace DB delete failure → throw before any other step (nothing else runs)', async () => {
    const db = makeDb()
    const deps = makeDeps()
    deleteGraceDatabaseMock.mockRejectedValue(new Error('grace delete blocked'))

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await expect(wipeAccountData(deps)).rejects.toThrow('grace delete blocked')
      // Grace is the very first step — a failure aborts before touching anything else.
      expect(broadcastSyncMock).not.toHaveBeenCalled()
      expect(deleteCocoDataMock).not.toHaveBeenCalled()
      expect(db.tables[0].clear).not.toHaveBeenCalled()
      expect(deps.security.deleteWallet).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('finally re-delete runs even when a middle step throws (catches a concurrent-tab revive)', async () => {
    makeDb()
    const deps = makeDeps()
    deleteCocoDataMock.mockRejectedValue(new Error('coco boom'))

    await expect(wipeAccountData(deps)).rejects.toThrow('coco boom')
    // Mandatory first delete + best-effort finally re-delete — the finally runs despite
    // the throw and never masks the original error.
    expect(deleteGraceDatabaseMock).toHaveBeenCalledTimes(2)
  })

  it('finally re-delete failure is swallowed — the original error still surfaces', async () => {
    makeDb()
    const deps = makeDeps()
    deps.security.deleteWallet.mockRejectedValue(new Error('secure storage down'))
    // First delete ok; the finally re-delete fails — it must not replace the ④ error.
    deleteGraceDatabaseMock
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('final grace delete blocked'))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      await expect(wipeAccountData(deps)).rejects.toThrow('secure storage down')
      expect(deleteGraceDatabaseMock).toHaveBeenCalledTimes(2)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('coco DB delete failure → throw, mnemonic survives (preserves retryable state)', async () => {
    const db = makeDb()
    const deps = makeDeps()
    deleteCocoDataMock.mockRejectedValue(new Error('Coco DB delete timed out'))

    await expect(wipeAccountData(deps)).rejects.toThrow('Coco DB delete timed out')
    expect(db.tables[0].clear).not.toHaveBeenCalled()
    // Key: the wallet record must survive for verifyPassword → retry to hold
    expect(deps.security.deleteWallet).not.toHaveBeenCalled()
    // Only the early broadcast (⓪) fired; no completion signal (⑥)
    expect(broadcastSyncMock).toHaveBeenCalledTimes(1)
  })

  it('zappi table clear failure → throw, mnemonic survives', async () => {
    makeDb({ failClear: true })
    const deps = makeDeps()

    await expect(wipeAccountData(deps)).rejects.toThrow('clear failed')
    expect(deps.security.deleteWallet).not.toHaveBeenCalled()
    expect(broadcastSyncMock).toHaveBeenCalledTimes(1)
  })

  it('mnemonic delete (④) failure → throw, later steps skipped — but data is already wiped', async () => {
    const db = makeDb()
    const deps = makeDeps()
    deps.security.deleteWallet.mockRejectedValue(new Error('secure storage down'))

    await expect(wipeAccountData(deps)).rejects.toThrow('secure storage down')
    // Data wipe completed before reaching here — a retry converges via idempotent re-run
    expect(deleteCocoDataMock).toHaveBeenCalled()
    expect(db.tables[0].clear).toHaveBeenCalled()
    expect(deps.removePasskey).not.toHaveBeenCalled()
    expect(broadcastSyncMock).toHaveBeenCalledTimes(1) // no completion signal (⑥)
  })

  it('db.delete() blocks forever → warns after timeout and continues (data was wiped at ㉠)', async () => {
    vi.useFakeTimers()
    makeDb({ deleteImpl: () => new Promise<void>(() => {}) })
    const deps = makeDeps()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const wipe = wipeAccountData(deps)
      // The delete gives up after 5s; the fake timers also stall the push store wipe that follows, which gives up after 2s.
      await vi.advanceTimersByTimeAsync(5_000 + 2_000)
      await wipe

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('zappi DB delete blocked/failed after clear'),
        expect.any(Error),
      )
      expect(deps.security.deleteWallet).toHaveBeenCalled()
      expect(deps.removePasskey).toHaveBeenCalled()
      expect(broadcastSyncMock).toHaveBeenCalledTimes(2)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('immediate db.delete() failure also warns then continues', async () => {
    makeDb({ deleteImpl: () => Promise.reject(new Error('delete refused')) })
    const deps = makeDeps()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      await wipeAccountData(deps)
      expect(deps.security.deleteWallet).toHaveBeenCalled()
      expect(broadcastSyncMock).toHaveBeenCalledTimes(2)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('support.destroy failure does not abort the wipe (aborting = more data left behind)', async () => {
    makeDb()
    const deps = makeDeps()
    deps.registry.support.destroy.mockRejectedValue(new Error('support down'))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      await wipeAccountData(deps)
      expect(deps.registry.dispose).toHaveBeenCalled()
      expect(deleteCocoDataMock).toHaveBeenCalled()
      expect(deps.security.deleteWallet).toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('wipes the notify key and friend names kept for the service worker, and does not wait on a database that never answers', async () => {
    const { PushContentStore } = await import('@/adapters/runtime/push-content-store')
    const clear = vi.spyOn(PushContentStore.prototype, 'clear').mockResolvedValue(undefined)
    makeDb()
    await wipeAccountData(makeDeps())
    expect(clear).toHaveBeenCalledTimes(1)

    vi.useFakeTimers()
    clear.mockImplementation(() => new Promise<void>(() => {}))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      makeDb()
      const deps = makeDeps()
      const wipe = wipeAccountData(deps)
      await vi.advanceTimersByTimeAsync(2_000)
      await wipe
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('push content wipe failed'), expect.any(Error))
      expect(deps.security.deleteWallet).toHaveBeenCalled()
    } finally {
      warn.mockRestore()
      clear.mockRestore()
    }
  })

  it('localStorage policy: delete account data, keep device defenses/preferences', async () => {
    makeDb()
    // To be deleted
    localStorage.setItem('zappi-anchor', '{"eventId":"old"}')
    localStorage.setItem('zappi-balance-cache', '{"total":999}')
    localStorage.setItem('zappi_last_alive_at', String(Date.now()))
    localStorage.setItem('zappi-card-sent', '[[],[]]')
    localStorage.setItem('zappi-mint-backup-sent', '["https://m.example"]')
    localStorage.setItem('zappi-nutzap-info-retired', '1')
    localStorage.setItem('zappi-inbox-epoch', '3')
    localStorage.setItem('zappi-notify-key', 'a'.repeat(64))
    localStorage.setItem('zappi-push-target', '{"identity":"i","target":"t"}')
    localStorage.setItem('zappi-myaddress-cache:deadbeef', '{"address":"old@zappi.link"}')
    localStorage.setItem('zappi-myaddress-cache:beefdead', '{"address":"other@zappi.link"}')
    // To be kept
    localStorage.setItem('zappi-swapout-intro-seen', '1')
    localStorage.setItem('zappi-swapout-notify-seen', '1')
    localStorage.setItem('zappi-language', 'ko')
    localStorage.setItem('zappi.ks.cursor', '1')
    localStorage.setItem('zappi_invite_attempts', '3')

    await wipeAccountData(makeDeps())

    expect(localStorage.getItem('zappi-anchor')).toBeNull()
    expect(localStorage.getItem('zappi-balance-cache')).toBeNull()
    expect(localStorage.getItem('zappi_last_alive_at')).toBeNull()
    expect(localStorage.getItem('zappi-card-sent')).toBeNull()
    expect(localStorage.getItem('zappi-mint-backup-sent')).toBeNull()
    expect(localStorage.getItem('zappi-nutzap-info-retired')).toBeNull()
    expect(localStorage.getItem('zappi-inbox-epoch')).toBeNull()
    expect(localStorage.getItem('zappi-notify-key')).toBeNull()
    expect(localStorage.getItem('zappi-push-target')).toBeNull()
    expect(localStorage.getItem('zappi-myaddress-cache:deadbeef')).toBeNull()
    expect(localStorage.getItem('zappi-myaddress-cache:beefdead')).toBeNull()
    expect(localStorage.getItem('zappi-swapout-intro-seen')).toBeNull()
    expect(localStorage.getItem('zappi-swapout-notify-seen')).toBeNull()
    expect(localStorage.getItem('zappi-language')).toBe('ko')
    expect(localStorage.getItem('zappi.ks.cursor')).toBe('1')
    expect(localStorage.getItem('zappi_invite_attempts')).toBe('3')
  })

  it('store reset: prior account state does not survive even before reload', async () => {
    makeDb()
    useAppStore.setState({ txRefreshTrigger: 7 })

    await wipeAccountData(makeDeps())

    expect(useAppStore.getState().txRefreshTrigger).toBe(0)
  })
  it('does not erase data until in-flight writers have settled', async () => {
    const db = makeDb()
    const deps = makeDeps()
    let finish!: () => void
    const pending = new Promise<void>((resolve) => { finish = resolve })
    const registry = { ...deps.registry, dispose: vi.fn(() => pending) }
    const wipe = wipeAccountData({ ...deps, registry })
    for (let i = 0; i < 10; i++) await Promise.resolve()
    expect(registry.dispose).toHaveBeenCalled()
    expect(deleteCocoDataMock).not.toHaveBeenCalled()
    expect(db.tables[0].clear).not.toHaveBeenCalled()
    finish()
    await wipe
    expect(deps.security.deleteWallet).toHaveBeenCalled()
  })

  it('fails closed on a stuck writer, preserving data and mnemonic for retry', async () => {
    vi.useFakeTimers()
    const db = makeDb()
    const deps = makeDeps()
    const registry = { ...deps.registry, dispose: () => new Promise<void>(() => {}) }
    const failure = expect(wipeAccountData({ ...deps, registry })).rejects.toThrow('wallet writer shutdown timed out')
    await vi.advanceTimersByTimeAsync(5_000)
    await failure
    expect(deleteCocoDataMock).not.toHaveBeenCalled()
    expect(db.tables[0].clear).not.toHaveBeenCalled()
    expect(deps.security.deleteWallet).not.toHaveBeenCalled()
    expect(deps.removePasskey).not.toHaveBeenCalled()
  })

})

describe('bindWipeAccount', () => {
  beforeEach(() => {
    deleteCocoDataMock.mockReset().mockResolvedValue(undefined)
    broadcastSyncMock.mockReset()
    deleteGraceDatabaseMock.mockReset().mockResolvedValue(undefined)
    countActivePayoutsMock.mockReset().mockResolvedValue(1)
    clearPayoutsMock.mockReset().mockResolvedValue(undefined)
    deletePayoutDatabaseMock.mockReset().mockResolvedValue(undefined)
    localStorage.clear()
  })

  it('refuses to wipe an active payout when no option is passed', async () => {
    makeDb()
    const deps = makeDeps()
    await expect(bindWipeAccount(deps)()).rejects.toMatchObject({ code: 'SWAP_OUT_ACTIVE' })
    expect(deps.security.deleteWallet).not.toHaveBeenCalled()
  })

  it('forwards allowActiveSwapOuts into wipeAccountData', async () => {
    makeDb()
    const deps = makeDeps()
    await bindWipeAccount(deps)({ allowActiveSwapOuts: true })
    expect(countActivePayoutsMock).not.toHaveBeenCalled()
    expect(deps.security.deleteWallet).toHaveBeenCalledTimes(1)
  })

  it('carries the log out anyway option from the logout handler to the wipe', async () => {
    makeDb()
    const deps = makeDeps()
    const reload = vi.fn()
    const originalLocation = window.location
    Object.defineProperty(window, 'location', {
      value: { ...originalLocation, reload },
      writable: true,
      configurable: true,
    })
    const security = {
      verifyPassword: vi.fn().mockResolvedValue(Ok(true)),
      deleteWallet: deps.security.deleteWallet,
    } as unknown as SecurityUseCase
    try {
      const { result } = renderHook(() =>
        useSecurityHandlers({ security, wipeAccount: bindWipeAccount(deps) }),
      )
      await expect(result.current.handleLogout('123456')).rejects.toMatchObject({
        code: 'SWAP_OUT_ACTIVE',
      })
      expect(deps.security.deleteWallet).not.toHaveBeenCalled()
      await expect(
        result.current.handleLogout('123456', { allowActiveSwapOuts: true }),
      ).resolves.toBe(true)
      expect(deps.security.deleteWallet).toHaveBeenCalledTimes(1)
      expect(reload).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'location', {
        value: originalLocation,
        writable: true,
        configurable: true,
      })
    }
  })
})
