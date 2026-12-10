import { describe, it, expect } from 'vitest'
import { buildOnchainSendMetadata } from '@/core/domain/onchain-send'

const base = { address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', quoteId: 'q1', feeId: 2 }

describe('buildOnchainSendMetadata', () => {
  it.each<[string, { feeSats?: number }, object]>([
    ['without a fee the key is absent', {}, base],
    ['with a fee', { feeSats: 7 }, { ...base, feeSats: 7 }],
    ['a zero fee is kept', { feeSats: 0 }, { ...base, feeSats: 0 }],
  ])('%s', (_name, extra, expected) => {
    expect(buildOnchainSendMetadata({ ...base, ...extra })).toStrictEqual(expected)
  })

  it('returns a fresh plain object and does not mutate its input', () => {
    const input = Object.freeze({ ...base })
    const a = buildOnchainSendMetadata(input)
    const b = buildOnchainSendMetadata(input)
    expect(a).not.toBe(b)
    expect(input).toStrictEqual(base)
  })
})
