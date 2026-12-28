import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INBOX_EPOCH_KEY, LocalInboxEpochStore } from '@/adapters/storage/inbox-epoch.store.adapter'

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

describe('LocalInboxEpochStore', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memory()))
  afterEach(() => vi.unstubAllGlobals())

  it('starts at 0, the first key', () => {
    expect(new LocalInboxEpochStore().get()).toBe(0)
  })

  it('keeps what is set', () => {
    const store = new LocalInboxEpochStore()
    store.set(4)

    expect(store.get()).toBe(4)
    expect(new LocalInboxEpochStore().get()).toBe(4)
  })

  it.each([['text', 'abc'], ['negative', '-2'], ['fractional', '1.5'], ['empty', ''], ['huge', '1e400'], ['unsafe', '99999999999999999999']])(
    'reads %s as 0, so a damaged value falls back to the first key',
    (_name, bad) => {
      vi.stubGlobal('localStorage', memory({ [INBOX_EPOCH_KEY]: bad }))

      expect(new LocalInboxEpochStore().get()).toBe(0)
    },
  )

  it('is back at 0 after clear, as for a new account', () => {
    const store = new LocalInboxEpochStore()
    store.set(6)

    store.clear()

    expect(store.get()).toBe(0)
  })

  it('does not throw when storage cannot be used, and still gives back what this run was given', () => {
    vi.stubGlobal('localStorage', closed)
    const store = new LocalInboxEpochStore()

    expect(store.get()).toBe(0)
    expect(() => store.set(2)).not.toThrow()
    expect(store.get()).toBe(2)
    expect(() => store.clear()).not.toThrow()
    expect(store.get()).toBe(0)
  })

  it('does not go down when storage was written to by another run with a lower number', () => {
    const store = new LocalInboxEpochStore()
    store.set(5)
    localStorage.setItem(INBOX_EPOCH_KEY, '2')

    expect(store.get()).toBe(5)
  })

  it('reads a higher number that storage holds than the one set in this run', () => {
    const store = new LocalInboxEpochStore()
    store.set(1)
    localStorage.setItem(INBOX_EPOCH_KEY, '7')

    expect(store.get()).toBe(7)
  })
})
