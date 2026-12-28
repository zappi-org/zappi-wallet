import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SentFingerprintStore } from '@/adapters/storage/sent-fingerprint.store.adapter'

const memory = () => {
  const map = new Map<string, string>()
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

describe('SentFingerprintStore', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memory()))
  afterEach(() => vi.unstubAllGlobals())

  it('keeps a value per key and clears only its own', () => {
    const a = new SentFingerprintStore('k-a')
    const b = new SentFingerprintStore('k-b')
    a.set('1')
    b.set('2')
    expect(a.get()).toBe('1')

    a.clear()

    expect(a.get()).toBeNull()
    expect(b.get()).toBe('2')
  })

  it('reads nothing, and does not throw, when storage cannot be used', () => {
    vi.stubGlobal('localStorage', closed)
    const store = new SentFingerprintStore('k')

    expect(() => store.set('1')).not.toThrow()
    expect(store.get()).toBeNull()
  })

  it('lets a logout carry on when storage cannot be cleared', () => {
    vi.stubGlobal('localStorage', closed)

    expect(() => new SentFingerprintStore('k').clear()).not.toThrow()
  })
})
