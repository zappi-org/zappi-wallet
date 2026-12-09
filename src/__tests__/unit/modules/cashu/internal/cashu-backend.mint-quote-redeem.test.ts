/**
 * Coco 2 mint-quote flow in cashu-backend: createMintQuote no longer creates a
 * mint op, so the canonical quote may exist with no op, execute() can return a
 * non-finalized op instead of throwing, and a remote ISSUED does not mean the
 * proofs are in the wallet yet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Amount } from '@cashu/coco-core'

const mocks = vi.hoisted(() => ({
  manager: {
    mint: { getAllMints: vi.fn(), addMint: vi.fn(), trustMint: vi.fn() },
    quotes: { mint: { get: vi.fn(), refresh: vi.fn() } },
    ops: { mint: { listByQuote: vi.fn(), prepare: vi.fn(), execute: vi.fn() } },
  },
}))

vi.mock('@/modules/cashu/internal/coco-sdk', () => ({
  getCocoManager: vi.fn(async () => mocks.manager),
  getPendingMintQuotes: vi.fn(async () => []),
}))

import {
  checkMintQuote,
  getMintOpStateLocal,
  redeemMintQuote,
} from '@/modules/cashu/internal/cashu-backend'
import { reconcileMintQuotes } from '@/modules/cashu/internal/cashu-recovery'
import type { PendingOperation } from '@/core/domain/pending-operation'
import type { PendingOperationRepository } from '@/core/ports/driven/pending-operation.repository.port'
import type { TransactionRepository } from '@/core/ports/driven/transaction.repository.port'
import { sat } from '@/core/domain/amount'
import { isAlreadyRedeemedQuote } from '@/core/services/route-execution.service'

const MINT = 'https://mint.example'
const QUOTE = 'quote-1'
const { quotes, ops } = mocks.manager

const quote = (paid: number, issued: number, amount = 21) => ({
  method: 'bolt11',
  quoteId: QUOTE,
  mintUrl: MINT,
  amount: Amount.from(amount),
  amountPaid: Amount.from(paid),
  amountIssued: Amount.from(issued),
})
const mintOp = (state: string, updatedAt = 1, extra: Record<string, unknown> = {}) => ({
  id: `op-${state}-${updatedAt}`, mintUrl: MINT, quoteId: QUOTE, state, updatedAt, ...extra,
})

beforeEach(() => {
  vi.resetAllMocks()
  mocks.manager.mint.getAllMints.mockResolvedValue([{ mintUrl: MINT, trusted: true }])
  ops.mint.listByQuote.mockResolvedValue([])
})

describe('getMintOpStateLocal / reconcile', () => {
  const pendingReceive = (): PendingOperation => ({
    id: 'tx-1', kind: 'mint-quote', accountId: MINT, amount: sat(21), createdAt: Date.now(),
    metadata: { quoteId: QUOTE },
  })
  const reconcile = async () => {
    const update = vi.fn()
    const result = await reconcileMintQuotes({
      pendingOpRepo: { list: vi.fn(async () => [pendingReceive()]) } as unknown as PendingOperationRepository,
      txRepo: { update } as unknown as TransactionRepository,
      mintOpLookup: getMintOpStateLocal,
    })
    return { update, result }
  }

  it('a canonical quote without an op is pending, and reconcile leaves the pending receive alone', async () => {
    quotes.mint.get.mockResolvedValue(quote(0, 0))

    await expect(getMintOpStateLocal(MINT, QUOTE)).resolves.toEqual({ state: 'pending' })
    const { update, result } = await reconcile()

    expect(update).not.toHaveBeenCalled()
    expect(result).toEqual({ settled: 0, failed: 0 })
  })

  it('null only when neither an op nor a canonical quote exists; reconcile then fails the tx', async () => {
    quotes.mint.get.mockResolvedValue(null)

    await expect(getMintOpStateLocal(MINT, QUOTE)).resolves.toBeNull()
    const { update } = await reconcile()

    expect(update).toHaveBeenCalledWith('tx-1', expect.objectContaining({ status: 'failed' }))
  })

  it('a finalized op wins over a newer failed op', async () => {
    ops.mint.listByQuote.mockResolvedValue([mintOp('failed', 9), mintOp('finalized', 1)])

    await expect(getMintOpStateLocal(MINT, QUOTE)).resolves.toEqual({ state: 'finalized' })
    expect(quotes.mint.get).not.toHaveBeenCalled()
  })
})

describe('redeemMintQuote', () => {
  it('rejects when execute returns a pending op (never resolves as success)', async () => {
    ops.mint.listByQuote.mockResolvedValue([mintOp('pending')])
    quotes.mint.refresh.mockResolvedValue(quote(21, 0))
    ops.mint.execute.mockResolvedValue(mintOp('pending'))

    await expect(redeemMintQuote(MINT, QUOTE, 21)).rejects.toThrow(/not finalized/)
  })

  it('refreshes the quote before execute and resolves when the op finalizes (existing op)', async () => {
    const existing = mintOp('pending')
    ops.mint.listByQuote.mockResolvedValue([existing])
    quotes.mint.refresh.mockResolvedValue(quote(21, 0))
    ops.mint.execute.mockResolvedValue(mintOp('finalized'))

    await expect(redeemMintQuote(MINT, QUOTE, 21)).resolves.toBeUndefined()

    expect(quotes.mint.refresh).toHaveBeenCalledWith({ mintUrl: MINT, quoteId: QUOTE })
    expect(quotes.mint.refresh.mock.invocationCallOrder[0]).toBeLessThan(ops.mint.execute.mock.invocationCallOrder[0])
    expect(ops.mint.execute).toHaveBeenCalledWith(existing)
    expect(ops.mint.prepare).not.toHaveBeenCalled()
  })

  it('no-op path: refresh runs before prepare and execute, and the amount comes from the refreshed quote', async () => {
    quotes.mint.refresh.mockResolvedValue(quote(77, 0, 77))
    const prepared = mintOp('pending', 5)
    ops.mint.prepare.mockResolvedValue(prepared)
    ops.mint.execute.mockResolvedValue(mintOp('finalized', 6))

    await redeemMintQuote(MINT, QUOTE, 5) // caller's expected amount is stale

    const [refreshAt] = quotes.mint.refresh.mock.invocationCallOrder
    expect(refreshAt).toBeLessThan(ops.mint.prepare.mock.invocationCallOrder[0])
    expect(refreshAt).toBeLessThan(ops.mint.execute.mock.invocationCallOrder[0])
    expect(ops.mint.prepare).toHaveBeenCalledWith({
      quote: { mintUrl: MINT, quoteId: QUOTE, method: 'bolt11' },
      amount: 77,
    })
    expect(ops.mint.execute).toHaveBeenCalledWith(prepared)
  })

  it('a failed latest op throws with its error and never prepares or executes', async () => {
    ops.mint.listByQuote.mockResolvedValue([mintOp('failed', 3, { error: 'mint said no' })])

    await expect(redeemMintQuote(MINT, QUOTE, 21)).rejects.toThrow(/failed: mint said no/)
    expect(ops.mint.prepare).not.toHaveBeenCalled()
    expect(ops.mint.execute).not.toHaveBeenCalled()
  })

  describe('joining the SDK auto-claim (init ops, already-tracked prepare)', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('an op stuck in init is waited out (10s bound), then throws a retryable error without prepare/execute', async () => {
      vi.useFakeTimers()
      ops.mint.listByQuote.mockResolvedValue([mintOp('init')])

      const outcome = redeemMintQuote(MINT, QUOTE, 21).then(() => null, (e: Error) => e)
      await vi.advanceTimersByTimeAsync(9_000)
      // still waiting: polled the op several times, not rejected yet
      expect(ops.mint.listByQuote.mock.calls.length).toBeGreaterThan(5)
      await vi.advanceTimersByTimeAsync(2_000)

      expect((await outcome)?.message).toMatch(/still being recovered, retry/)
      expect(ops.mint.prepare).not.toHaveBeenCalled()
      expect(ops.mint.execute).not.toHaveBeenCalled()
    })

    it('an init op that leaves init after a few polls is joined: refresh, then execute on it', async () => {
      vi.useFakeTimers()
      const pending = mintOp('pending', 2)
      ops.mint.listByQuote
        .mockResolvedValueOnce([mintOp('init', 1)])
        .mockResolvedValueOnce([mintOp('init', 1)])
        .mockResolvedValue([pending])
      quotes.mint.refresh.mockResolvedValue(quote(21, 0))
      ops.mint.execute.mockResolvedValue(mintOp('finalized', 3))

      const done = redeemMintQuote(MINT, QUOTE, 21)
      await vi.advanceTimersByTimeAsync(1_000)
      await expect(done).resolves.toBeUndefined()

      expect(ops.mint.execute).toHaveBeenCalledWith(pending)
      expect(ops.mint.prepare).not.toHaveBeenCalled()
      expect(quotes.mint.refresh.mock.invocationCallOrder[0]).toBeLessThan(ops.mint.execute.mock.invocationCallOrder[0])
    })

    it('prepare "already tracked by operation" re-lists the op and executes it', async () => {
      const tracked = mintOp('pending', 4)
      ops.mint.listByQuote.mockResolvedValueOnce([]).mockResolvedValue([tracked])
      quotes.mint.refresh.mockResolvedValue(quote(21, 0))
      ops.mint.prepare.mockRejectedValue(new Error('Quote quote-1 is already tracked by operation op-x'))
      ops.mint.execute.mockResolvedValue(mintOp('finalized', 5))

      await expect(redeemMintQuote(MINT, QUOTE, 21)).resolves.toBeUndefined()

      expect(ops.mint.execute).toHaveBeenCalledWith(tracked)
      expect(quotes.mint.refresh.mock.invocationCallOrder[0]).toBeLessThan(ops.mint.prepare.mock.invocationCallOrder[0])
    })

    it('already-tracked with the tracked op still in init waits it out, then executes it', async () => {
      vi.useFakeTimers()
      const pending = mintOp('pending', 6)
      ops.mint.listByQuote
        .mockResolvedValueOnce([]) // initial lookup
        .mockResolvedValueOnce([mintOp('init', 5)]) // re-list after the prepare conflict
        .mockResolvedValue([pending]) // after the poll
      quotes.mint.refresh.mockResolvedValue(quote(21, 0))
      ops.mint.prepare.mockRejectedValue(new Error('already tracked by operation op-x'))
      ops.mint.execute.mockResolvedValue(mintOp('finalized', 7))

      const done = redeemMintQuote(MINT, QUOTE, 21)
      await vi.advanceTimersByTimeAsync(1_000)
      await expect(done).resolves.toBeUndefined()

      expect(ops.mint.execute).toHaveBeenCalledWith(pending)
    })

    it('already-tracked with a failed tracked op throws its error and never executes', async () => {
      ops.mint.listByQuote
        .mockResolvedValueOnce([])
        .mockResolvedValue([mintOp('failed', 8, { error: 'mint said no' })])
      quotes.mint.refresh.mockResolvedValue(quote(21, 0))
      ops.mint.prepare.mockRejectedValue(new Error('already tracked by operation op-x'))

      await expect(redeemMintQuote(MINT, QUOTE, 21)).rejects.toThrow(/failed: mint said no/)
      expect(ops.mint.execute).not.toHaveBeenCalled()
    })

    it('a different prepare error is rethrown untouched', async () => {
      quotes.mint.refresh.mockResolvedValue(quote(21, 0))
      const boom = new Error('network down')
      ops.mint.prepare.mockRejectedValue(boom)

      await expect(redeemMintQuote(MINT, QUOTE, 21)).rejects.toBe(boom)
      expect(ops.mint.execute).not.toHaveBeenCalled()
    })
  })

  it('a finalized op carrying an error throws, and the message is not mistaken for an already-redeemed success', async () => {
    ops.mint.listByQuote.mockResolvedValue([mintOp('pending')])
    quotes.mint.refresh.mockResolvedValue(quote(21, 0))
    ops.mint.execute.mockResolvedValue(mintOp('finalized', 9, { error: 'Token already issued for quote' }))

    const error = await redeemMintQuote(MINT, QUOTE, 21).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(Error)
    const message = (error as Error).message
    expect(message).toContain('was finalized with an error and no proofs were restored')
    expect(message).toContain('already-issued')
    expect(message.toLowerCase()).not.toContain('already issued')
    expect(isAlreadyRedeemedQuote(error)).toBe(false)
    // cashu-recovery.ts recoverPendingQuotes matches on the same phrase
    expect(message.includes('already issued')).toBe(false)
  })
})

describe('checkMintQuote', () => {
  const refreshTo = (paid: number, issued: number) => {
    quotes.mint.get.mockResolvedValue(quote(0, 0))
    quotes.mint.refresh.mockResolvedValue(quote(paid, issued))
  }

  it('remote ISSUED with a local non-finalized op reports PAID so the claim path keeps running', async () => {
    refreshTo(21, 21)
    ops.mint.listByQuote.mockResolvedValue([mintOp('pending')])

    await expect(checkMintQuote(MINT, QUOTE)).resolves.toEqual({ state: 'PAID' })
  })

  it('remote ISSUED with a finalized op, or with no op, is ISSUED', async () => {
    refreshTo(21, 21)
    ops.mint.listByQuote.mockResolvedValue([mintOp('finalized')])
    await expect(checkMintQuote(MINT, QUOTE)).resolves.toEqual({ state: 'ISSUED' })

    ops.mint.listByQuote.mockResolvedValue([])
    await expect(checkMintQuote(MINT, QUOTE)).resolves.toEqual({ state: 'ISSUED' })
  })

  it('an unknown remote state falls back to UNPAID, and an untracked quote is null', async () => {
    quotes.mint.get.mockResolvedValue(quote(0, 0))
    quotes.mint.refresh.mockResolvedValue({ method: 'bolt12', quoteId: QUOTE, mintUrl: MINT }) // no derived state
    await expect(checkMintQuote(MINT, QUOTE)).resolves.toEqual({ state: 'UNPAID' })

    quotes.mint.get.mockResolvedValue(null)
    await expect(checkMintQuote(MINT, QUOTE)).resolves.toBeNull()
  })
})
