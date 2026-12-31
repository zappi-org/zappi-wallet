import { describe, expect, it } from 'vitest'
import { classifySender, decideIncomingToken, reviewReason } from '@/core/domain/incoming-token-decision'

describe('classifySender', () => {
  it('only a friend is a friend, only a block is blocked, anything else is a stranger', () => {
    expect(classifySender({ state: 'friend' })).toBe('friend')
    expect(classifySender({ state: 'blocked' })).toBe('blocked')
    expect(classifySender(null)).toBe('stranger')
    for (const state of ['none', 'outgoing', 'incoming'] as const) {
      expect(classifySender({ state })).toBe('stranger')
    }
  })
})

describe('reviewReason', () => {
  it("only a friend's token waits for the mint alone; anyone else's waits for the user", () => {
    expect(reviewReason('friend')).toBe('mint')
    expect(reviewReason('stranger')).toBe('sender')
    expect(reviewReason('blocked')).toBe('sender')
  })
})

describe('decideIncomingToken', () => {
  const base = { mintTrusted: true }

  it('takes a friend token from a trusted mint on its own', () => {
    expect(decideIncomingToken({ ...base, sender: 'friend' })).toBe('receive')
  })

  it('asks about a friend token from a mint I have not trusted', () => {
    expect(decideIncomingToken({ ...base, sender: 'friend', mintTrusted: false })).toBe('review')
  })

  it('asks about a stranger token even from a trusted mint', () => {
    expect(decideIncomingToken({ ...base, sender: 'stranger' })).toBe('review')
  })

  it('drops a blocked sender whatever else is true', () => {
    expect(decideIncomingToken({ sender: 'blocked', mintTrusted: true })).toBe('ignore')
  })
})
