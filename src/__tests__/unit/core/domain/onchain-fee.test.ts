import { describe, it, expect } from 'vitest'
import { ONCHAIN_DEFAULT_TARGET_BLOCKS, selectOnchainFeeOption } from '@/core/domain/onchain-fee'
import type { OnchainFeeOption } from '@/core/domain/onchain-fee'

const opt = (id: number, targetBlocks: number, fee: number): OnchainFeeOption => ({ id, targetBlocks, fee })

const ONE_THREE_SIX = [opt(1, 1, 900), opt(2, 3, 600), opt(3, 6, 300)]

describe('ONCHAIN_DEFAULT_TARGET_BLOCKS', () => {
  it('is 3', () => {
    expect(ONCHAIN_DEFAULT_TARGET_BLOCKS).toBe(3)
  })
})

describe('selectOnchainFeeOption', () => {
  it('returns undefined for no options', () => {
    expect(selectOnchainFeeOption([])).toBeUndefined()
    expect(selectOnchainFeeOption([], 6)).toBeUndefined()
  })

  it.each([1, 3, 25])('a single option with targetBlocks %i is returned for any target', (blocks) => {
    const only = opt(7, blocks, 500)
    for (const target of [undefined, 1, 3, 6, 100]) expect(selectOnchainFeeOption([only], target)).toBe(only)
  })

  // [name, options, target, expected id]
  it.each<[string, OnchainFeeOption[], number | undefined, number | undefined]>([
    ['1/3/6, default target => 3', ONE_THREE_SIX, undefined, 2],
    ['1/3/6, explicit target 3 => 3', ONE_THREE_SIX, 3, 2],
    ['1/3/6, target 1 => 1', ONE_THREE_SIX, 1, 1],
    ['1/3/6, target 6 => 6', ONE_THREE_SIX, 6, 3],
    ['1/3/6, target 2 => 1 (closest from below)', ONE_THREE_SIX, 2, 1],
    ['1/3/6, target 5 => 3 (closest from below)', ONE_THREE_SIX, 5, 2],
    ['1/3/6, target 100 => 6', ONE_THREE_SIX, 100, 3],
    ['1 and 6 only, default target => 1', [opt(10, 1, 900), opt(11, 6, 300)], undefined, 10],
    ['6 and 12 only, default target => 6 (none below, pick smallest)', [opt(20, 6, 300), opt(21, 12, 100)], undefined, 20],
    ['12 and 6 unordered, default target => 6', [opt(21, 12, 100), opt(20, 6, 300)], undefined, 20],
    ['unordered 6/1/3, default target => 3', [opt(3, 6, 300), opt(1, 1, 900), opt(2, 3, 600)], undefined, 2],
    ['all above target 2 picks the smallest', [opt(5, 10, 50), opt(6, 4, 80), opt(7, 20, 10)], 2, 6],
    ['explicit undefined target uses the default', ONE_THREE_SIX, undefined, 2],
    ['NaN target falls back to the default', ONE_THREE_SIX, NaN, 2],
    ['Infinity target falls back to the default', ONE_THREE_SIX, Infinity, 2],
    ['-Infinity target falls back to the default', ONE_THREE_SIX, -Infinity, 2],
    ['only non-finite targetBlocks options => undefined', [opt(1, NaN, 1), opt(2, Infinity, 2)], undefined, undefined],
    ['non-finite targetBlocks options are ignored in a mix', [opt(1, NaN, 1), opt(2, 6, 300), opt(3, Infinity, 2)], undefined, 2],
    // ties on targetBlocks: lower fee, then lower id, only within the winning group
    ['tie below target: lower fee wins', [opt(1, 3, 200), opt(9, 3, 100)], undefined, 9],
    ['tie below target: lower fee wins (reversed input)', [opt(9, 3, 100), opt(1, 3, 200)], undefined, 9],
    ['tie below target, same fee: lower id wins', [opt(5, 3, 100), opt(2, 3, 100)], undefined, 2],
    ['tie below target, same fee: lower id wins (reversed input)', [opt(2, 3, 100), opt(5, 3, 100)], undefined, 2],
    ['tie with none below target: lower fee wins', [opt(1, 6, 200), opt(3, 12, 10), opt(9, 6, 100)], undefined, 9],
    ['tie with none below target, same fee: lower id wins', [opt(5, 6, 100), opt(1, 12, 1), opt(2, 6, 100)], undefined, 2],
    ['fee tiebreak does not cross targetBlocks groups', [opt(1, 1, 1), opt(2, 3, 500)], undefined, 2],
  ])('%s', (_name, options, target, expectedId) => {
    expect(selectOnchainFeeOption(options, target)?.id).toBe(expectedId)
  })

  it('handles 300_000 options without throwing', () => {
    const options = Array.from({ length: 300_000 }, (_, i) => opt(i + 1, i + 1, 1000))
    expect(selectOnchainFeeOption(options)).toBe(options[2])
  })

  it('target argument overrides the default', () => {
    expect(selectOnchainFeeOption(ONE_THREE_SIX)?.id).toBe(2)
    expect(selectOnchainFeeOption(ONE_THREE_SIX, 6)?.id).toBe(3)
    expect(selectOnchainFeeOption(ONE_THREE_SIX, 1)?.id).toBe(1)
  })

  it('does not mutate or reorder the input array', () => {
    const options = [opt(3, 6, 300), opt(1, 1, 900), opt(2, 3, 600)]
    const snapshot = options.map((o) => ({ ...o }))
    const refs = [...options]
    selectOnchainFeeOption(options)
    expect(options).toEqual(snapshot)
    options.forEach((o, i) => expect(o).toBe(refs[i]))
  })

  it('works on a frozen array of frozen elements', () => {
    const options = Object.freeze([Object.freeze(opt(1, 1, 900)), Object.freeze(opt(2, 3, 600))])
    expect(selectOnchainFeeOption(options)).toBe(options[1])
  })

  it('returns the same element reference and keeps extra properties of the generic type', () => {
    const options = [
      { id: 1, targetBlocks: 1, fee: 900, label: 'fast' },
      { id: 2, targetBlocks: 3, fee: 600, label: 'normal' },
    ]
    const picked = selectOnchainFeeOption(options)
    expect(picked).toBe(options[1])
    expect(picked?.label).toBe('normal')
  })

  it('always returns an element of the input', () => {
    const options = [opt(4, 2, 10), opt(5, 8, 5), opt(6, 2, 10)]
    for (const target of [undefined, 0, 1, 2, 3, 8, 50]) {
      expect(options).toContain(selectOnchainFeeOption(options, target))
    }
  })
})
