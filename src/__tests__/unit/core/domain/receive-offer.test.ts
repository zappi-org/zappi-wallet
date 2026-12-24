import { describe, it, expect } from 'vitest'
import {
  createReceiveOffer, retireReceiveOffer, matchesOffer, normalizeOfferDescription,
} from '@/core/domain/receive-offer'

const base = { id: 'o1', kind: 'bolt12' as const, accountId: 'm', encoded: 'lno1x', ref: 'q1', createdAt: 1 }

describe('receive-offer', () => {
  it('starts active with no expiry', () => {
    const o = createReceiveOffer(base)
    expect(o.status).toBe('active')
    expect('expiresAt' in o).toBe(false)
  })
  it('matches by mint and normalized description', () => {
    const o = createReceiveOffer({ ...base, description: 'coffee' })
    expect(matchesOffer(o, 'm', ' coffee ')).toBe(true)
    expect(matchesOffer(o, 'm', undefined)).toBe(false)
    expect(matchesOffer(o, 'other', 'coffee')).toBe(false)
    expect(matchesOffer(createReceiveOffer(base), 'm', '')).toBe(true)
  })
  it('retired offers are not handed out', () => {
    expect(matchesOffer(retireReceiveOffer(createReceiveOffer(base)), 'm')).toBe(false)
  })
  it('normalizes blank descriptions', () => {
    expect(normalizeOfferDescription('  ')).toBeUndefined()
  })
})
