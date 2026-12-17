import { beforeEach, describe, expect, it } from 'vitest'
import { markSwapOutSeen, readSeenSwapOuts } from '@/ui/utils/swap-out-seen'

describe('swap-out seen ids', () => {
  beforeEach(() => localStorage.clear())

  it('starts empty and remembers what was acknowledged', () => {
    expect(readSeenSwapOuts().size).toBe(0)
    markSwapOutSeen('a')
    markSwapOutSeen('b')
    expect([...readSeenSwapOuts()].sort()).toEqual(['a', 'b'])
  })

  it('keeps only the most recent ids so the list cannot grow forever', () => {
    for (let index = 0; index < 80; index++) markSwapOutSeen(`id-${index}`)
    const seen = readSeenSwapOuts()
    expect(seen.size).toBe(50)
    expect(seen.has('id-79')).toBe(true)
    expect(seen.has('id-0')).toBe(false)
  })

  it('survives corrupt storage', () => {
    localStorage.setItem('zappi-swapout-seen', '{not json')
    expect(readSeenSwapOuts().size).toBe(0)
    markSwapOutSeen('x')
    expect(readSeenSwapOuts().has('x')).toBe(true)
  })
})
