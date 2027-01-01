/**
 * DexieIncomingReviewQueue — durable review queue for untrusted-mint payments.
 *
 * Key invariants:
 * - enqueue notifies only after the durable put completes — Zustand is just a mirror
 * - re-enqueue is idempotent on the externalId PK (crash-replay premise)
 * - bigint amount survives the string round-trip (avoids IDB structured-clone drift)
 * - listByMint absorbs trailing-slash variants
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DexieIncomingReviewQueue } from '@/adapters/storage/dexie/dexie-incoming-review-queue.store'
import { getDatabase, resetDatabase } from '@/adapters/storage/dexie/schema'
import type { PendingIncomingReview } from '@/core/types'
import { INCOMING_REVIEW } from '@/core/constants'

function makeReview(overrides: Partial<PendingIncomingReview> = {}): PendingIncomingReview {
  return {
    externalId: 'event-1',
    token: {
      type: 'cashu-token',
      token: 'cashuA...',
      amount: { value: 21n, unit: 'sat' },
      mintUrl: 'https://mint.test',
      memo: 'hi',
    },
    queuedAt: 1_000,
    requestId: 'req-1',
    senderPubkey: 'pk-sender',
    txId: 'tx-1',
    source: 'gift-wrap',
    ...overrides,
  }
}

describe('DexieIncomingReviewQueue', () => {
  let queue: DexieIncomingReviewQueue
  let onEnqueued: (review: PendingIncomingReview) => void
  let onRemoved: (externalId: string) => void
  let onHeld: (externalId: string) => void

  beforeEach(async () => {
    await resetDatabase()
    onEnqueued = vi.fn()
    onRemoved = vi.fn()
    onHeld = vi.fn()
    queue = new DexieIncomingReviewQueue({ onEnqueued, onRemoved, onHeld })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await resetDatabase()
  })

  it('enqueue persists durably then notifies the UI mirror', async () => {
    const review = makeReview()

    await queue.enqueue(review)

    expect(await getDatabase().incomingReviews.get('event-1')).toBeTruthy()
    expect(onEnqueued).toHaveBeenCalledWith(review)
  })

  it('round-trips every field including the bigint amount', async () => {
    const review = makeReview()
    await queue.enqueue(review)

    const [loaded] = await queue.listAll()

    expect(loaded).toEqual(review)
    expect(loaded.token.amount.value).toBe(21n)
  })

  it('re-enqueue with the same externalId is idempotent (crash replay)', async () => {
    await queue.enqueue(makeReview())
    await queue.enqueue(makeReview({ queuedAt: 2_000 }))

    const all = await queue.listAll()
    expect(all).toHaveLength(1)
    expect(all[0].queuedAt).toBe(2_000)
  })

  it('a replay of a held token keeps it held', async () => {
    await queue.enqueue(makeReview())
    await queue.hold('event-1')
    await queue.enqueue(makeReview({ queuedAt: 2_000 }))

    expect((await queue.listAll()).map((r) => [r.externalId, r.held, r.queuedAt])).toEqual([['event-1', true, 2_000]])
  })

  it('listByMint absorbs trailing-slash variants and sorts by queuedAt', async () => {
    await queue.enqueue(makeReview({ externalId: 'b', queuedAt: 2 }))
    await queue.enqueue(
      makeReview({
        externalId: 'a',
        queuedAt: 1,
        token: { ...makeReview().token, mintUrl: 'https://mint.test/' },
      }),
    )
    await queue.enqueue(
      makeReview({
        externalId: 'other',
        token: { ...makeReview().token, mintUrl: 'https://other.mint' },
      }),
    )

    const reviews = await queue.listByMint('https://mint.test/')

    expect(reviews.map((r) => r.externalId)).toEqual(['a', 'b'])
  })

  it('listByMint absorbs :443/host-case variants; path case is preserved (Phase 2 canonical)', async () => {
    await queue.enqueue(
      makeReview({
        externalId: 'variant',
        token: { ...makeReview().token, mintUrl: 'https://Mint.Test:443/' },
      }),
    )
    await queue.enqueue(
      makeReview({
        externalId: 'path-case',
        token: { ...makeReview().token, mintUrl: 'https://mint.test/API' },
      }),
    )

    const matched = await queue.listByMint('https://mint.test')
    expect(matched.map((r) => r.externalId)).toEqual(['variant'])

    // path case is significant — stays a distinct mint
    const pathMatched = await queue.listByMint('https://mint.test/api')
    expect(pathMatched).toEqual([])
  })

  it('close deletes the row and notifies; closing a missing id changes nothing', async () => {
    await queue.enqueue(makeReview())

    await queue.close('event-1', 'deleted')
    expect(await queue.listAll()).toHaveLength(0)
    expect(onRemoved).toHaveBeenCalledWith('event-1')

    await expect(queue.close('missing', 'deleted')).resolves.toBeUndefined()
  })

  it('optional fields survive a round-trip as undefined', async () => {
    await queue.enqueue(
      makeReview({
        requestId: undefined,
        senderPubkey: undefined,
        txId: undefined,
        token: { type: 'cashu-token', token: 't', amount: { value: 1n, unit: 'sat' }, mintUrl: 'https://m' },
        source: 'recovery',
      }),
    )

    const [loaded] = await queue.listAll()
    expect(loaded.requestId).toBeUndefined()
    expect(loaded.senderPubkey).toBeUndefined()
    expect(loaded.txId).toBeUndefined()
    expect(loaded.token.memo).toBeUndefined()
    expect(loaded.source).toBe('recovery')
    expect(loaded.held).toBeUndefined()
  })

  describe('closing', () => {
    it('removes the review and leaves a record without the token', async () => {
      await queue.enqueue(makeReview({ externalId: 'to-close' }))
      vi.spyOn(Date, 'now').mockReturnValue(5_000)

      await queue.close('to-close', 'received')

      expect(await queue.listAll()).toEqual([])
      const [closed] = await queue.listClosed()
      expect(closed).toEqual({
        externalId: 'to-close',
        mintUrl: 'https://mint.test',
        amount: { value: 21n, unit: 'sat' },
        memo: 'hi',
        senderPubkey: 'pk-sender',
        queuedAt: 1_000,
        closedAt: 5_000,
        outcome: 'received',
      })
      // No token in what stays: nothing in history can be redeemed.
      expect(JSON.stringify(await getDatabase().incomingReviewHistory.toArray())).not.toContain('cashuA')
      expect(onRemoved).toHaveBeenCalledWith('to-close')
    })

    it('closing one that is not there leaves no record but still lets the UI mirror drop it', async () => {
      await queue.close('missing', 'deleted')

      expect(await queue.listClosed()).toEqual([])
      expect(onRemoved).toHaveBeenCalledWith('missing')
    })

    it('lists the newest first and keeps what each outcome was', async () => {
      await queue.enqueue(makeReview({ externalId: 'a' }))
      await queue.enqueue(makeReview({ externalId: 'b' }))
      vi.spyOn(Date, 'now').mockReturnValueOnce(10).mockReturnValueOnce(20)
      await queue.close('a', 'received')
      await queue.close('b', 'deleted')

      expect((await queue.listClosed()).map((c) => [c.externalId, c.outcome])).toEqual([['b', 'deleted'], ['a', 'received']])
    })
  })

  describe('holding', () => {
    it('marks the review held and keeps it queued', async () => {
      await queue.enqueue(makeReview({ externalId: 'keep' }))

      await queue.hold('keep')

      expect((await queue.listAll()).map((r) => [r.externalId, r.held])).toEqual([['keep', true]])
      expect(onHeld).toHaveBeenCalledWith('keep')
    })

    it('holding one that is not there changes nothing and tells nobody', async () => {
      await queue.hold('missing')

      expect(await queue.listAll()).toEqual([])
      expect(onHeld).not.toHaveBeenCalled()
    })
  })

  describe('the waiting limit', () => {
    const fill = async (n: number, held = false) => {
      for (let i = 0; i < n; i++) {
        await queue.enqueue(makeReview({ externalId: `${held ? 'h' : 'w'}${i}`, queuedAt: 100 + i, held: held || undefined }))
      }
    }

    it('past the limit the oldest waiting tokens are closed as deleted', async () => {
      await fill(INCOMING_REVIEW.WAITING_LIMIT)
      await queue.enqueue(makeReview({ externalId: 'newest', queuedAt: 9_999 }))

      const left = await queue.listAll()
      expect(left).toHaveLength(INCOMING_REVIEW.WAITING_LIMIT)
      expect(left.map((r) => r.externalId)).not.toContain('w0')
      expect(left.map((r) => r.externalId)).toContain('newest')
      const [dropped] = await queue.listClosed()
      expect([dropped.externalId, dropped.outcome]).toEqual(['w0', 'deleted'])
      expect(onRemoved).toHaveBeenCalledWith('w0')
    }, 60_000)

    it('a held token is not counted and is never let go', async () => {
      await fill(3, true)
      await fill(INCOMING_REVIEW.WAITING_LIMIT)

      const left = await queue.listAll()
      expect(left).toHaveLength(INCOMING_REVIEW.WAITING_LIMIT + 3)
      expect(await queue.listClosed()).toEqual([])
    }, 60_000)
  })
})
