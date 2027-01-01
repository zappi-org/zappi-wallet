/**
 * useInbox — what waits for the user's say, gathered for the inbox sheet and its icon.
 *
 * "In progress" is a token nobody has taken yet, a friend request nobody has answered, a friend's
 * request to pay and a swap still moving; "history" is a token already received or deleted, a request
 * to pay that ended and a swap that ended.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { selectSwapOuts } from '@/store/selectors'
import type { Relation } from '@/core/domain/relation'
import type { IncomingPaymentRequest } from '@/core/domain/friend-payment-request'
import type { ClosedIncomingReview, PendingIncomingReview } from '@/core/types'
import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'
import { isSwapOutTerminalStage } from '@/ui/utils/swap-out-labels'
import { useServiceRegistry } from './use-service-registry'

export type InboxItem =
  | { kind: 'token'; id: string; at: number; review: PendingIncomingReview }
  | { kind: 'friend'; id: string; at: number; relation: Relation }
  | { kind: 'swap'; id: string; at: number; swap: SwapOutView }
  | { kind: 'closed-friend'; id: string; at: number; relation: Relation }
  | { kind: 'request'; id: string; at: number; request: IncomingPaymentRequest; /** ms left when it was read. */ leftMs: number }
  | { kind: 'closed-request'; id: string; at: number; request: IncomingPaymentRequest }
  | { kind: 'closed-token'; id: string; at: number; closed: ClosedIncomingReview }

export interface Inbox {
  /** Newest first. */
  active: InboxItem[]
  history: InboxItem[]
  /** Something the user has to answer: a token not yet kept, a friend request. A moving swap does not count. */
  needsAttention: boolean
}

export function useInbox(isOpen: boolean): Inbox {
  const { relation, eventBus, incomingReviewQueue, friendPaymentRequest } = useServiceRegistry()
  const reviews = useAppStore((s) => s.pendingIncomingReviews)
  const swaps = useAppStore(selectSwapOuts)
  const [all, setAll] = useState<Relation[]>([])
  const [closed, setClosed] = useState<ClosedIncomingReview[]>([])
  const [requests, setRequests] = useState<{ list: IncomingPaymentRequest[]; readAt: number }>({ list: [], readAt: 0 })
  const [endedRequests, setEndedRequests] = useState<IncomingPaymentRequest[]>([])

  // Overlapping reads can settle out of order: only the newest one is applied.
  const relationsSeq = useRef(0)
  const closedSeq = useRef(0)
  const requestsSeq = useRef(0)
  const endedSeq = useRef(0)

  useEffect(() => {
    const load = () => {
      const seq = ++relationsSeq.current
      void relation.list().then((list) => { if (seq === relationsSeq.current) setAll(list ?? []) }, () => {})
    }
    load()
    return eventBus.on('relations:changed', load)
  }, [relation, eventBus])

  // Requests a friend sent: read on mount, when one arrives and whenever the sheet opens (one may have ended since).
  useEffect(() => {
    const load = () => {
      const seq = ++requestsSeq.current
      // A registry that knows no requests (a stub) shows none.
      void (friendPaymentRequest?.listPending?.() ?? Promise.resolve([])).then(
        (list) => {
          const readAt = Date.now()
          if (seq === requestsSeq.current) setRequests({ list: (list ?? []).filter((r) => r.expiresAt > readAt), readAt })
        },
        () => {},
      )
    }
    load()
    // One that ended (paid, declined, expired) leaves the list at once, on every screen that shows the dot.
    const offs = (['payment-request:received', 'payment-request:changed'] as const).map((type): unknown => eventBus.on(type, load))
    return () => { for (const off of offs) if (typeof off === 'function') (off as () => void)() }
  }, [friendPaymentRequest, eventBus, isOpen])

  useEffect(() => {
    if (!isOpen) return
    const load = () => {
      const seq = ++endedSeq.current
      void (friendPaymentRequest?.listEnded?.() ?? Promise.resolve([])).then(
        (list) => { if (seq === endedSeq.current) setEndedRequests(list ?? []) },
        () => {},
      )
    }
    load()
    const off: unknown = eventBus.on('payment-request:changed', load)
    return typeof off === 'function' ? (off as () => void) : undefined
  }, [isOpen, friendPaymentRequest, eventBus])

  // The finished tokens only matter once the sheet is open, and they are read again each time it opens
  // and whenever the queue changes (a review leaving it is added to them). Keyed on the ids, not the count:
  // one leaving while another arrives keeps the count the same.
  const reviewKey = reviews.map((r) => r.externalId).join('|')
  useEffect(() => {
    if (!isOpen) return
    const seq = ++closedSeq.current
    void incomingReviewQueue.listClosed().then((list) => { if (seq === closedSeq.current) setClosed(list) }, () => {})
  }, [isOpen, incomingReviewQueue, reviewKey])

  return useMemo(() => {
    const friends = all.filter((r) => r.state === 'incoming')
    // A newer request from someone answered before shows only as a waiting row.
    const answered = all.filter((r) => r.answered && r.state !== 'incoming')
    const active: InboxItem[] = [
      ...reviews.map((review): InboxItem => ({ kind: 'token', id: `t:${review.externalId}`, at: review.queuedAt, review })),
      ...requests.list.map((request): InboxItem => ({ kind: 'request', id: `q:${request.id}`, at: request.receivedAt, request, leftMs: request.expiresAt - requests.readAt })),
      ...friends.map((r): InboxItem => ({ kind: 'friend', id: `f:${r.pubkey}`, at: r.receivedAt ?? 0, relation: r })),
      ...(swaps ?? []).filter((s) => !isSwapOutTerminalStage(s.stage)).map((swap): InboxItem => ({ kind: 'swap', id: `s:${swap.id}`, at: swap.createdAt, swap })),
    ].sort((a, b) => b.at - a.at)
    const history: InboxItem[] = [
      ...answered.map((r): InboxItem => ({ kind: 'closed-friend', id: `a:${r.pubkey}`, at: r.answered!.at, relation: r })),
      ...endedRequests.map((request): InboxItem => ({ kind: 'closed-request', id: `x:${request.id}`, at: request.receivedAt, request })),
      ...closed.map((c): InboxItem => ({ kind: 'closed-token', id: `c:${c.externalId}`, at: c.closedAt, closed: c })),
      ...(swaps ?? []).filter((s) => isSwapOutTerminalStage(s.stage)).map((swap): InboxItem => ({ kind: 'swap', id: `s:${swap.id}`, at: swap.createdAt, swap })),
    ].sort((a, b) => b.at - a.at)
    return {
      active,
      history,
      needsAttention: reviews.some((r) => !r.held) || friends.length > 0 || requests.list.length > 0,
    }
  }, [reviews, all, swaps, closed, requests, endedRequests])
}
