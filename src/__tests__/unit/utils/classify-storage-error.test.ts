import { describe, it, expect, afterEach } from 'vitest'
import Dexie from 'dexie'
import { classifyStorageError, isStorageInitFailure } from '@/utils/classify-storage-error'
import { tagStorageInitError } from '@/composition/storage-init-error'

const named = (name: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(name), { name }, extra)

describe('classifyStorageError', () => {
  it('DatabaseClosedError wrapping UpgradeError via inner -> upgrade-failed', () => {
    const err = named('DatabaseClosedError', { inner: named('UpgradeError') })
    expect(classifyStorageError(err)).toBe('upgrade-failed')
  })

  it('VersionError directly -> newer-version', () => {
    expect(classifyStorageError(named('VersionError'))).toBe('newer-version')
  })

  it('VersionError nested in a plain Error cause -> newer-version', () => {
    expect(classifyStorageError(new Error('x', { cause: named('VersionError') }))).toBe('newer-version')
  })

  // Dexie reports an open() VersionError as DatabaseClosedError{inner: VersionError};
  // the specific VersionError must win over the generic wrapper.
  it('DatabaseClosedError wrapping VersionError via inner -> newer-version', () => {
    expect(classifyStorageError(named('DatabaseClosedError', { inner: named('VersionError') }))).toBe('newer-version')
  })

  it.each(['QuotaExceededError', 'OpenFailedError', 'SchemaError', 'InvalidStateError'])(
    '%s -> upgrade-failed',
    (name) => {
      expect(classifyStorageError(named(name))).toBe('upgrade-failed')
    },
  )

  it('non-storage values -> null', () => {
    expect(classifyStorageError(new Error('network down'))).toBeNull()
    expect(classifyStorageError(new TypeError('bad'))).toBeNull()
    expect(classifyStorageError('DatabaseClosedError')).toBeNull()
    expect(classifyStorageError(null)).toBeNull()
    expect(classifyStorageError(undefined)).toBeNull()
  })

  it('unrelated wrapper around a storage cause is still classified', () => {
    expect(classifyStorageError(new Error('boom', { cause: named('UpgradeError') }))).toBe('upgrade-failed')
  })

  it('cyclic inner/cause chains terminate', () => {
    const a: Record<string, unknown> = { name: 'Foo' }
    const b: Record<string, unknown> = { name: 'Bar', inner: a }
    a.cause = b
    expect(classifyStorageError(a)).toBeNull()
    const c: Record<string, unknown> = { name: 'Foo' }
    c.inner = c
    expect(classifyStorageError(c)).toBeNull()
  })

  // ── REAL errors produced by Dexie 4 on fake-indexeddb ──
  describe('real Dexie / IndexedDB errors', () => {
    const open = async (name: string, v1: Record<string, string>, v2: Record<string, string>, seed?: (d: Dexie) => Promise<void>) => {
      const a = new Dexie(name)
      a.version(1).stores(v1)
      await a.open()
      await seed?.(a)
      a.close()
      const b = new Dexie(name)
      b.version(2).stores(v2)
      return b
    }
    afterEach(async () => {
      await Dexie.delete('real-upgrade')
      await Dexie.delete('real-constraint')
    })

    it('primary-key change: UpgradeError from open() and DatabaseClosedError{inner: UpgradeError} afterwards', async () => {
      const b = await open('real-upgrade', { t: '&x' }, { t: '&y' })
      const openErr = await b.open().catch((e) => e)
      expect(openErr.name).toBe('UpgradeError')
      expect(classifyStorageError(openErr)).toBe('upgrade-failed')
      const later = await b.table('t').count().catch((e) => e)
      expect(later.name).toBe('DatabaseClosedError')
      expect(later.inner?.name).toBe('UpgradeError')
      expect(classifyStorageError(later)).toBe('upgrade-failed')
      b.close()
    })

    it('unique index over duplicate rows: AbortError(ConstraintError) -> upgrade-failed', async () => {
      const b = await open('real-constraint', { t: '++id, k' }, { t: '++id, &k' }, (a) => a.table('t').bulkAdd([{ k: 1 }, { k: 1 }]).then(() => {}))
      const openErr = await b.open().catch((e) => e)
      expect(openErr.name).toBe('AbortError')
      expect(openErr.inner?.name).toBe('ConstraintError')
      expect(classifyStorageError(openErr)).toBe('upgrade-failed')
      const later = await b.table('t').count().catch((e) => e)
      expect(classifyStorageError(later)).toBe('upgrade-failed')
      b.close()
    })

    it('a fetch-style AbortError (no ConstraintError in chain) is not a storage failure', () => {
      const e = new Error('The user aborted a request')
      e.name = 'AbortError'
      expect(classifyStorageError(e)).toBeNull()
    })

    it('real native VersionError wrapped in Dexie DatabaseClosedError -> newer-version', async () => {
      const a = new Dexie('real-version')
      a.version(3).stores({ t: 'id' })
      await a.open()
      a.close()
      const req = indexedDB.open('real-version', 1) // lower than the stored native version
      const native = await new Promise<Error>((resolve) => { req.onerror = () => resolve(req.error as Error) })
      expect(native.name).toBe('VersionError')
      const wrapped = new Dexie.DatabaseClosedError(native)
      expect(wrapped.name).toBe('DatabaseClosedError')
      expect(classifyStorageError(wrapped)).toBe('newer-version')
      await Dexie.delete('real-version')
    })
  })

  describe('isStorageInitFailure', () => {
    it('is true only for the tagged wrapper', () => {
      const original = named('DatabaseClosedError')
      expect(isStorageInitFailure(tagStorageInitError(original))).toBe(true)
      expect(isStorageInitFailure(original)).toBe(false)
      expect(isStorageInitFailure(new Error('x', { cause: tagStorageInitError(original) }))).toBe(false)
      expect(isStorageInitFailure(null)).toBe(false)
      expect(isStorageInitFailure('storageInit')).toBe(false)
    })
  })
})
