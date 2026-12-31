import { describe, expect, it } from 'vitest'
import { classifySender, decideIncomingToken } from '@/core/domain/incoming-token-decision'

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

describe('decideIncomingToken', () => {
  const base = { mintTrusted: true, paysOpenRequest: false }

  it('takes a friend token from a trusted mint on its own', () => {
    expect(decideIncomingToken({ ...base, sender: 'friend' })).toBe('receive')
  })

  it('asks about a friend token from a mint I have not trusted', () => {
    expect(decideIncomingToken({ ...base, sender: 'friend', mintTrusted: false })).toBe('review')
  })

  it('asks about a stranger token even from a trusted mint', () => {
    expect(decideIncomingToken({ ...base, sender: 'stranger' })).toBe('review')
  })

  it('takes a stranger token that pays my open request, from a trusted mint', () => {
    expect(decideIncomingToken({ ...base, sender: 'stranger', paysOpenRequest: true })).toBe('receive')
  })

  it('still asks when it pays my request from a mint I have not trusted', () => {
    expect(decideIncomingToken({ ...base, sender: 'stranger', paysOpenRequest: true, mintTrusted: false })).toBe('review')
  })

  it('drops a blocked sender whatever else is true', () => {
    expect(decideIncomingToken({ sender: 'blocked', mintTrusted: true, paysOpenRequest: true })).toBe('ignore')
  })
})
