import { describe, it, expect, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { PendingIncomingReview } from '@/core/types'
import type { ServiceRegistry } from '@/core/ports/driving/service-registry'

vi.mock('@/ui/hooks/use-redeem-token', () => ({ useRedeemToken: () => vi.fn() }))
vi.mock('@/store', () => ({
  useAppStore: (sel: (s: unknown) => unknown) => sel({ settings: { posDevices: [] }, removeIncomingReview: vi.fn() }),
}))

import { useReceiveHandlers } from '@/ui/hooks/use-receive-handlers'

const review = { externalId: 'x' } as PendingIncomingReview

function setup() {
  const close = vi.fn().mockResolvedValue(undefined)
  const registry = { processedStore: { save: vi.fn().mockResolvedValue(undefined) }, incomingReviewQueue: { close } } as unknown as ServiceRegistry
  const { result } = renderHook(() =>
    useReceiveHandlers({ serviceRegistry: registry, refreshAll: vi.fn(), resolveReview: vi.fn() }),
  )
  return { result, close }
}

describe('handleRejectIncomingReview', () => {
  it('closes the review as deleted', async () => {
    const { result, close } = setup()
    await result.current.handleRejectIncomingReview(review)
    expect(close).toHaveBeenCalledWith('x', 'deleted')
  })
})
