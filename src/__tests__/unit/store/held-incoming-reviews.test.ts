import { beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { selectHasPendingItems, selectPendingCount } from '@/store/selectors'
import type { PendingIncomingReview } from '@/core/types'

function review(externalId: string): PendingIncomingReview {
  return {
    externalId,
    token: { type: 'cashu-token', token: `cashuA-${externalId}`, amount: { value: 5n, unit: 'sat' }, mintUrl: 'https://m' },
    queuedAt: 1,
    source: 'gift-wrap',
  }
}

describe('held incoming reviews in the store', () => {
  beforeEach(() => {
    useAppStore.setState({ pendingIncomingReviews: [], pendingRetries: 0, failedIncomingsCount: 0 })
  })

  it('marks only that review held and leaves the rest', () => {
    const { enqueueIncomingReview, holdIncomingReview } = useAppStore.getState()
    enqueueIncomingReview(review('a'))
    enqueueIncomingReview(review('b'))

    holdIncomingReview('a')

    expect(useAppStore.getState().pendingIncomingReviews.map((r) => [r.externalId, r.held])).toEqual([
      ['a', true],
      ['b', undefined],
    ])
  })

  it('a held review is not counted as waiting', () => {
    const { enqueueIncomingReview, holdIncomingReview } = useAppStore.getState()
    enqueueIncomingReview(review('a'))
    enqueueIncomingReview(review('b'))
    expect(selectPendingCount(useAppStore.getState())).toBe(2)

    holdIncomingReview('a')
    expect(selectPendingCount(useAppStore.getState())).toBe(1)

    holdIncomingReview('b')
    expect(selectPendingCount(useAppStore.getState())).toBe(0)
    expect(selectHasPendingItems(useAppStore.getState())).toBe(false)
  })
})
