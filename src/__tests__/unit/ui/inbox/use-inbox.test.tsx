import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { PendingIncomingReview } from '@/core/types'

const state = { reviews: [] as PendingIncomingReview[], swaps: [] as unknown[] }
const incoming = vi.fn()
const listClosed = vi.fn()
// A small bus: a listener that was unsubscribed no longer hears `emit`.
const listeners = new Set<{ type: string; fn: () => void }>()
const on = vi.fn((type: string, fn: () => void) => {
  const entry = { type, fn }
  listeners.add(entry)
  return () => { listeners.delete(entry) }
})
const emit = (type: string) => { for (const l of [...listeners]) if (l.type === type) l.fn() }

vi.mock('@/store', () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ pendingIncomingReviews: state.reviews, swapOuts: state.swaps }) }))
vi.mock('@/store/selectors', () => ({ selectSwapOuts: (s: { swapOuts: unknown }) => s.swapOuts }))
// One registry for every render, as in the app: a new object each time would re-run the effects.
const pendingRequests = vi.fn()
const endedRequests = vi.fn()
const registry = { relation: { list: incoming }, eventBus: { on }, incomingReviewQueue: { listClosed }, friendPaymentRequest: { listPending: pendingRequests, listEnded: endedRequests } }
vi.mock('@/ui/hooks/use-service-registry', () => ({ useServiceRegistry: () => registry }))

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
const answeredRel = (pubkey: string, outcome: string, at: number, state = outcome === 'accepted' ? 'friend' : 'none') => ({ pubkey, state, version: 1, changeId: 'c', closedAt: 0, source: 'local', answered: { outcome, at } })
const payReq = (id: string, over: Record<string, unknown> = {}) => ({ id, requestId: id, from: 'bob', creq: 'c', amount: 5, unit: 'sat', mints: [], sentAt: 1, receivedAt: 10, expiresAt: Date.now() + 3600_000, status: 'pending', ...over })
const swap = (id: string, stage: string, createdAt: number) => ({ id, stage, createdAt })

describe('useInbox', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listeners.clear()
    state.reviews = []
    state.swaps = []
    incoming.mockResolvedValue([])
    listClosed.mockResolvedValue([])
    pendingRequests.mockResolvedValue([])
    endedRequests.mockResolvedValue([])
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

  it('lists answered requests in history, newest answer first, accepted and declined', async () => {
    incoming.mockResolvedValue([answeredRel('bob', 'declined', 5), answeredRel('amy', 'accepted', 9)])
    const { result } = renderHook(() => useInbox(false))
    await waitFor(() => expect(result.current.history.map((i) => i.id)).toEqual(['a:amy', 'a:bob']))
    expect(result.current.history.every((i) => i.kind === 'closed-friend')).toBe(true)
    expect(result.current.needsAttention).toBe(false)
  })

  it('someone asking again shows only as a waiting row, not in history', async () => {
    incoming.mockResolvedValue([{ ...relation('amy', 20), answered: { outcome: 'declined', at: 5 } }])
    const { result } = renderHook(() => useInbox(false))
    await waitFor(() => expect(result.current.active.map((i) => i.id)).toEqual(['f:amy']))
    expect(result.current.history).toEqual([])
  })

  it('reads the relations again when they change, and stops listening on unmount', async () => {
    const { result, unmount } = renderHook(() => useInbox(false))
    await waitFor(() => expect(incoming).toHaveBeenCalledTimes(1))
    expect(on).toHaveBeenCalledWith('relations:changed', expect.any(Function))

    incoming.mockResolvedValue([relation('alice', 1)])
    on.mock.calls[0][1]()
    await waitFor(() => expect(result.current.active.map((i) => i.id)).toEqual(['f:alice']))

    unmount()
    // the relations, and the requests that arrive and that end, are all unsubscribed: no event reads again
    const reads = incoming.mock.calls.length
    const pending = pendingRequests.mock.calls.length
    emit('relations:changed')
    emit('payment-request:received')
    emit('payment-request:changed')
    expect(incoming.mock.calls.length).toBe(reads)
    expect(pendingRequests.mock.calls.length).toBe(pending)
  })

  it('an open sheet also stops re-reading the ended requests after unmount', async () => {
    const { unmount } = renderHook(() => useInbox(true))
    await waitFor(() => expect(endedRequests).toHaveBeenCalledTimes(1))
    unmount()
    emit('payment-request:changed')
    expect(endedRequests).toHaveBeenCalledTimes(1)
  })

  it('an older read that settles late does not overwrite a newer one', async () => {
    let late!: (v: unknown) => void
    incoming.mockReturnValueOnce(new Promise((r) => { late = r }))
    const { result } = renderHook(() => useInbox(false))
    await waitFor(() => expect(incoming).toHaveBeenCalledTimes(1))

    incoming.mockResolvedValue([relation('new', 2)])
    on.mock.calls[0][1]()
    await waitFor(() => expect(result.current.active.map((i) => i.id)).toEqual(['f:new']))
    await act(async () => { late([relation('old', 1)]) })
    expect(result.current.active.map((i) => i.id)).toEqual(['f:new'])
  })

  it('reads the finished tokens again when one review leaves as another arrives (same count)', async () => {
    state.reviews = [review('a', 1)]
    const { rerender } = renderHook(() => useInbox(true))
    await waitFor(() => expect(listClosed).toHaveBeenCalledTimes(1))

    state.reviews = [review('b', 2)]
    rerender()
    await waitFor(() => expect(listClosed).toHaveBeenCalledTimes(2))
  })

  it('an older finished-token read that settles late does not overwrite a newer one', async () => {
    const closedRow = (id: string) => ({ externalId: id, mintUrl: 'm', amount: { value: 1n, unit: 'sat' }, queuedAt: 0, closedAt: 1, outcome: 'received' })
    let late!: (v: unknown) => void
    listClosed.mockReturnValueOnce(new Promise((r) => { late = r })).mockResolvedValue([closedRow('new')])
    state.reviews = [review('a', 1)]
    const { result, rerender } = renderHook(() => useInbox(true))
    await waitFor(() => expect(listClosed).toHaveBeenCalledTimes(1))

    state.reviews = []
    rerender()
    await waitFor(() => expect(result.current.history.map((i) => i.id)).toEqual(['c:new']))
    await act(async () => { late([closedRow('old')]) })
    expect(result.current.history.map((i) => i.id)).toEqual(['c:new'])
  })

  it('a friend\'s request waits in progress and asks for an answer', async () => {
    pendingRequests.mockResolvedValue([payReq('bob:r1')])
    const { result } = renderHook(() => useInbox(false))
    await waitFor(() => expect(result.current.active.map((i) => i.id)).toEqual(['q:bob:r1']))
    expect(result.current.needsAttention).toBe(true)
    expect(result.current.active[0]).toMatchObject({ kind: 'request' })
  })

  it('a request whose time has run out is not waiting', async () => {
    pendingRequests.mockResolvedValue([payReq('bob:old', { expiresAt: Date.now() - 1 }), payReq('bob:new')])
    const { result } = renderHook(() => useInbox(false))
    await waitFor(() => expect(result.current.active.map((i) => i.id)).toEqual(['q:bob:new']))
  })

  it('reads the requests again when one arrives, and when the sheet opens', async () => {
    const { rerender } = renderHook(({ open }) => useInbox(open), { initialProps: { open: false } })
    await waitFor(() => expect(pendingRequests).toHaveBeenCalledTimes(1))
    const call = on.mock.calls.find(([type]) => type === 'payment-request:received')!
    pendingRequests.mockResolvedValue([payReq('bob:r2')])
    call[1]()
    await waitFor(() => expect(pendingRequests).toHaveBeenCalledTimes(2))
    rerender({ open: true })
    await waitFor(() => expect(pendingRequests).toHaveBeenCalledTimes(3))
  })

  it('drops a request from the dot as soon as it ends, with the sheet closed', async () => {
    pendingRequests.mockResolvedValue([payReq('bob:r1')])
    const { result } = renderHook(() => useInbox(false))
    await waitFor(() => expect(result.current.needsAttention).toBe(true))
    pendingRequests.mockResolvedValue([])
    on.mock.calls.filter(([type]) => type === 'payment-request:changed').forEach(([, fn]) => fn())
    await waitFor(() => expect(result.current.needsAttention).toBe(false))
  })

  it('ended requests go to history only once the sheet is open, and do not ask for an answer', async () => {
    endedRequests.mockResolvedValue([payReq('bob:p', { status: 'paid' })])
    const closedSheet = renderHook(() => useInbox(false))
    await waitFor(() => expect(pendingRequests).toHaveBeenCalled())
    expect(endedRequests).not.toHaveBeenCalled()
    expect(closedSheet.result.current.history).toEqual([])

    const open = renderHook(() => useInbox(true))
    await waitFor(() => expect(open.result.current.history.map((i) => i.id)).toEqual(['x:bob:p']))
    expect(open.result.current.needsAttention).toBe(false)
  })
})
