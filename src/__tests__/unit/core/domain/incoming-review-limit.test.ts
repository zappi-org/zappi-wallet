import { describe, expect, it } from 'vitest'
import { reviewsOverLimit } from '@/core/domain/incoming-review-limit'

const waiting = (n: number) => Array.from({ length: n }, (_, i) => ({ externalId: `e${i}`, queuedAt: i }))

describe('reviewsOverLimit', () => {
  it('lets nothing go at or under the limit', () => {
    expect(reviewsOverLimit(waiting(3), 3)).toEqual([])
    expect(reviewsOverLimit([], 3)).toEqual([])
  })

  it('lets the oldest go first, however the list is ordered', () => {
    const shuffled = [waiting(5)[3], waiting(5)[0], waiting(5)[4], waiting(5)[1], waiting(5)[2]]
    expect(reviewsOverLimit(shuffled, 3)).toEqual(['e0', 'e1'])
  })
})
