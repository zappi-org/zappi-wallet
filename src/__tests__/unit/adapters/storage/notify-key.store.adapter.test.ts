import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalNotifyKeyStore, NOTIFY_KEY_STORAGE_KEY } from '@/adapters/storage/notify-key.store.adapter'

const KEY = 'a'.repeat(64)
const memory = (initial: Record<string, string> = {}) => {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  }
}
const closed = {
  getItem: () => { throw new Error('denied') },
  setItem: () => { throw new Error('denied') },
  removeItem: () => { throw new Error('denied') },
}

describe('LocalNotifyKeyStore', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memory()))
  afterEach(() => vi.unstubAllGlobals())

  it('has no key until one is set, and keeps it for the next run', () => {
    expect(new LocalNotifyKeyStore().get()).toBeNull()
    new LocalNotifyKeyStore().set(KEY)

    expect(new LocalNotifyKeyStore().get()).toBe(KEY)
  })

  it('reads anything that is not a 64-hex key as no key', () => {
    vi.stubGlobal('localStorage', memory({ [NOTIFY_KEY_STORAGE_KEY]: 'not-a-key' }))
    expect(new LocalNotifyKeyStore().get()).toBeNull()
  })

  it('forgets the key when cleared', () => {
    const store = new LocalNotifyKeyStore()
    store.set(KEY)
    store.clear()

    expect(store.get()).toBeNull()
    expect(new LocalNotifyKeyStore().get()).toBeNull()
  })

  it('sees a clear that another instance made, so a logout or another tab is not undone', () => {
    const mine = new LocalNotifyKeyStore()
    mine.set(KEY)
    new LocalNotifyKeyStore().clear()

    expect(mine.get()).toBeNull()
  })

  it('keeps the key for this run when storage refuses it, and still clears', () => {
    vi.stubGlobal('localStorage', closed)
    const store = new LocalNotifyKeyStore()
    store.set(KEY)
    expect(store.get()).toBe(KEY)

    expect(() => store.clear()).not.toThrow()
    expect(store.get()).toBeNull()
  })
})
