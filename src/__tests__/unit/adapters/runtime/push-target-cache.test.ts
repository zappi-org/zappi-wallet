import { describe, expect, it, vi } from 'vitest'
import { PushTargetCache, type PushTargetStorage } from '@/adapters/runtime/push-target-cache'

const memory = (): PushTargetStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) }
}

describe('PushTargetCache', () => {
  it('returns the target only for the subscription it was made from', () => {
    const cache = new PushTargetCache(memory())
    cache.set('sub-a', 'target-a')
    expect(cache.get()).toBe('target-a')
    expect(cache.getFor('sub-a')).toBe('target-a')
    expect(cache.getFor('sub-b')).toBeUndefined()
  })

  it('survives a restart: a new cache over the same storage reads it', () => {
    const storage = memory()
    new PushTargetCache(storage).set('sub-a', 'target-a')
    expect(new PushTargetCache(storage).getFor('sub-a')).toBe('target-a')
  })

  it('tells listeners when it changes, and only then', () => {
    const cache = new PushTargetCache(memory())
    const onChange = vi.fn()
    const stop = cache.subscribe(onChange)
    cache.clear() // nothing held: no change
    expect(onChange).not.toHaveBeenCalled()
    cache.set('s', 't')
    cache.clear()
    expect(onChange).toHaveBeenCalledTimes(2)
    stop()
    cache.set('s', 't')
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('reads garbage as empty and survives storage that throws or is missing', () => {
    const storage = memory()
    storage.data.set('zappi-push-target', 'not json')
    expect(new PushTargetCache(storage).get()).toBeUndefined()
    storage.data.set('zappi-push-target', '{"identity":1}')
    expect(new PushTargetCache(storage).get()).toBeUndefined()

    const broken: PushTargetStorage = {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('full') },
      removeItem: () => { throw new Error('blocked') },
    }
    const cache = new PushTargetCache(broken)
    expect(() => cache.set('s', 't')).not.toThrow()
    expect(cache.get()).toBeUndefined()
    const none = new PushTargetCache(null)
    none.set('s', 't')
    expect(none.get()).toBeUndefined()
  })
})
