import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import type { PendingIncomingReview } from '@/core/types'

const state = { reviews: [] as PendingIncomingReview[], swaps: [] as unknown[] }
const incoming = vi.fn()
const listClosed = vi.fn()
const on = vi.fn(() => () => {})

vi.mock('@/store', () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ pendingIncomingReviews: state.reviews, swapOuts: state.swaps }) }))
vi.mock('@/store/selectors', () => ({ selectSwapOuts: (s: { swapOuts: unknown }) => s.swapOuts }))
vi.mock('@/ui/hooks/use-service-registry', () => ({
  useServiceRegistry: () => ({ relation: { listIncoming: incoming }, eventBus: { on }, incomingReviewQueue: { listClosed } }),
}))

import { useInbox } from '@/ui/hooks/use-inbox'

const review = (id: string, queuedAt: number, held = false): PendingIncomingReview => ({
  externalId: id,
  token: { type: 'cashu-token', token: id, amount: { value: 1n, unit: 'sat' }, mintUrl: 'https://m' },
  queuedAt,
  senderPubkey: 's',
  source: 'gift-wrap',
  ...(held && { held }),
})
const relation = (pubkey: string, receivedAt: number) => ({ pubkey, state: 'incoming', version: 1, changeId: 'c', closedAt: 0, source: 'local', receivedAt })
const swap = (id: string, stage: string, createdAt: number) => ({ id, stage, createdAt })

describe('useInbox', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.reviews = []
    state.swaps = []
    incoming.mockResolvedValue([])
    listClosed.mockResolvedValue([])
  })

  it('puts waiting things in progress, newest first, and finished swaps in history', async () => {
    state.reviews = [review('old', 10)]
    state.swaps = [swap('moving', 'paying', 30), swap('done', 'completed', 5)]
    incoming.mockResolvedValue([relation('alice', 20)])
    const { result } = renderHook(() => useInbox(false))

    await waitFor(() => expect(result.current.active.map((i) => i.id)).toEqual(['s:moving', 'f:alice', 't:old']))
    expect(result.current.history.map((i) => i.id)).toEqual(['s:done'])
  })

  it('a token kept or a swap moving does not ask for an answer; a friend request or a free token does', async () => {
    state.reviews = [review('kept', 1, true)]
    state.swaps = [swap('moving', 'paying', 2)]
    const kept = renderHook(() => useInbox(false))
    await waitFor(() => expect(incoming).toHaveBeenCalled())
    expect(kept.result.current.needsAttention).toBe(false)

    state.reviews = [review('free', 1)]
    expect(renderHook(() => useInbox(false)).result.current.needsAttention).toBe(true)

    state.reviews = []
    incoming.mockResolvedValue([relation('alice', 1)])
    const { result } = renderHook(() => useInbox(false))
    await waitFor(() => expect(result.current.needsAttention).toBe(true))
  })

  it('reads the finished tokens only while the sheet is open', async () => {
    listClosed.mockResolvedValue([{ externalId: 'x', mintUrl: 'm', amount: { value: 1n, unit: 'sat' }, queuedAt: 0, closedAt: 9, outcome: 'received' }])
    const closedSheet = renderHook(() => useInbox(false))
    await waitFor(() => expect(incoming).toHaveBeenCalled())
    expect(listClosed).not.toHaveBeenCalled()
    expect(closedSheet.result.current.history).toEqual([])

    const open = renderHook(() => useInbox(true))
    await waitFor(() => expect(open.result.current.history.map((i) => i.id)).toEqual(['c:x']))
  })
})
