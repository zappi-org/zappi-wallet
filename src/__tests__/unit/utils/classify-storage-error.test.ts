import { describe, it, expect, afterEach } from 'vitest'
import Dexie from 'dexie'
import { isStorageError, isStorageInitFailure } from '@/utils/classify-storage-error'
import { tagStorageInitError } from '@/composition/storage-init-error'

const named = (name: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(name), { name }, extra)

describe('isStorageError', () => {
  it('DatabaseClosedError wrapping UpgradeError via inner -> true', () => {
    const err = named('DatabaseClosedError', { inner: named('UpgradeError') })
    expect(isStorageError(err)).toBe(true)
  })

  it('VersionError directly -> true (blocks as upgrade-failed)', () => {
    expect(isStorageError(named('VersionError'))).toBe(true)
  })

  it('VersionError nested in a plain Error cause -> true (blocks as upgrade-failed)', () => {
    expect(isStorageError(new Error('x', { cause: named('VersionError') }))).toBe(true)
  })

  // Dexie reports an open() VersionError as DatabaseClosedError{inner: VersionError};
  // VersionError is still a storage error name, so it blocks (as the ordinary upgrade-failed screen).
  it('DatabaseClosedError wrapping VersionError via inner -> true (blocks as upgrade-failed)', () => {
    expect(isStorageError(named('DatabaseClosedError', { inner: named('VersionError') }))).toBe(true)
  })

  it.each(['QuotaExceededError', 'OpenFailedError', 'SchemaError', 'InvalidStateError'])(
    '%s -> true',
    (name) => {
      expect(isStorageError(named(name))).toBe(true)
    },
  )

  it('non-storage values -> null', () => {
    expect(isStorageError(new Error('network down'))).toBe(false)
    expect(isStorageError(new TypeError('bad'))).toBe(false)
    expect(isStorageError('DatabaseClosedError')).toBe(false)
    expect(isStorageError(null)).toBe(false)
    expect(isStorageError(undefined)).toBe(false)
  })

  it('unrelated wrapper around a storage cause is still classified', () => {
    expect(isStorageError(new Error('boom', { cause: named('UpgradeError') }))).toBe(true)
  })

  it('cyclic inner/cause chains terminate', () => {
    const a: Record<string, unknown> = { name: 'Foo' }
    const b: Record<string, unknown> = { name: 'Bar', inner: a }
    a.cause = b
    expect(isStorageError(a)).toBe(false)
    const c: Record<string, unknown> = { name: 'Foo' }
    c.inner = c
    expect(isStorageError(c)).toBe(false)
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
      expect(isStorageError(openErr)).toBe(true)
      const later = await b.table('t').count().catch((e) => e)
      expect(later.name).toBe('DatabaseClosedError')
      expect(later.inner?.name).toBe('UpgradeError')
      expect(isStorageError(later)).toBe(true)
      b.close()
    })

    it('unique index over duplicate rows: AbortError(ConstraintError) -> true', async () => {
      const b = await open('real-constraint', { t: '++id, k' }, { t: '++id, &k' }, (a) => a.table('t').bulkAdd([{ k: 1 }, { k: 1 }]).then(() => {}))
      const openErr = await b.open().catch((e) => e)
      expect(openErr.name).toBe('AbortError')
      expect(openErr.inner?.name).toBe('ConstraintError')
      expect(isStorageError(openErr)).toBe(true)
      const later = await b.table('t').count().catch((e) => e)
      expect(isStorageError(later)).toBe(true)
      b.close()
    })

    it('a fetch-style AbortError (no ConstraintError in chain) is not a storage failure', () => {
      const e = new Error('The user aborted a request')
      e.name = 'AbortError'
      expect(isStorageError(e)).toBe(false)
    })

    it('real native VersionError wrapped in Dexie DatabaseClosedError -> true (blocks as upgrade-failed)', async () => {
      const a = new Dexie('real-version')
      a.version(3).stores({ t: 'id' })
      await a.open()
      a.close()
      const req = indexedDB.open('real-version', 1) // lower than the stored native version
      const native = await new Promise<Error>((resolve) => { req.onerror = () => resolve(req.error as Error) })
      expect(native.name).toBe('VersionError')
      const wrapped = new Dexie.DatabaseClosedError(native)
      expect(wrapped.name).toBe('DatabaseClosedError')
      expect(isStorageError(wrapped)).toBe(true)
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
