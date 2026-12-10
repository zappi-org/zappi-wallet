/**
 * cleanAndRecoverStaleMintOps — an abandon deletes the quote locally, which for a
 * PAID quote strands sats at the mint. So before ANY abandon it refreshes the quote
 * and abandons only when the mint says UNPAID and the quote has expired.
 * (Separate file from cashu-recovery.test.ts: it needs coco-sdk mocked module-wide.)
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Amount } from '@cashu/coco-core'

const mocks = vi.hoisted(() => ({
  manager: {
    ops: { mint: { listPending: vi.fn() }, melt: { listPrepared: vi.fn(), cancel: vi.fn() }, send: { listPrepared: vi.fn(), cancel: vi.fn() } },
    quotes: { mint: { refresh: vi.fn() } },
  },
  abandonMintQuote: vi.fn(),
  mintAndReceive: vi.fn(),
}))

vi.mock('@/modules/cashu/internal/coco-sdk', () => ({
  getCocoManager: vi.fn(async () => mocks.manager),
  abandonMintQuote: mocks.abandonMintQuote,
}))
vi.mock('@/modules/cashu/internal/cashu-backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/cashu/internal/cashu-backend')>()),
  mintAndReceive: mocks.mintAndReceive,
}))

import { cleanAndRecoverStaleMintOps, sweepStalePreparedOps } from '@/modules/cashu/internal/cashu-recovery'

const MINT = 'https://mint.example'
const DAY = 24 * 60 * 60 * 1000
const { refresh } = mocks.manager.quotes.mint

const staleOp = (quoteId = 'q1') => ({
  id: `op-${quoteId}`, method: 'bolt11', mintUrl: MINT, quoteId, state: 'pending', amount: Amount.from(21), createdAt: Date.now() - 2 * DAY,
})
const remote = (paid: number, issued: number, expirySec: number | null) => ({
  method: 'bolt11', quoteId: 'q1', mintUrl: MINT, amount: Amount.from(21),
  amountPaid: Amount.from(paid), amountIssued: Amount.from(issued), expiry: expirySec,
})
const past = () => Math.floor(Date.now() / 1000) - 60
const future = () => Math.floor(Date.now() / 1000) + 3600

beforeEach(() => {
  vi.resetAllMocks()
  mocks.abandonMintQuote.mockResolvedValue(undefined)
})

describe('cleanAndRecoverStaleMintOps', () => {
  it('keeps a stale op whose remote quote is PAID (skipped++, nothing abandoned)', async () => {
    mocks.manager.ops.mint.listPending.mockResolvedValue([staleOp()])
    refresh.mockResolvedValue(remote(21, 0, past()))

    await expect(cleanAndRecoverStaleMintOps()).resolves.toEqual({ recovered: 0, abandoned: 0, failed: 0, skipped: 1 })
    expect(refresh).toHaveBeenCalledWith({ mintUrl: MINT, quoteId: 'q1' })
    expect(mocks.abandonMintQuote).not.toHaveBeenCalled()
  })

  it('keeps a stale op whose quote is UNPAID but not yet expired', async () => {
    mocks.manager.ops.mint.listPending.mockResolvedValue([staleOp()])
    refresh.mockResolvedValue(remote(0, 0, future()))

    await expect(cleanAndRecoverStaleMintOps()).resolves.toMatchObject({ abandoned: 0, skipped: 1 })
    expect(mocks.abandonMintQuote).not.toHaveBeenCalled()
  })

  it('abandons a stale op whose quote is UNPAID and expired', async () => {
    mocks.manager.ops.mint.listPending.mockResolvedValue([staleOp()])
    refresh.mockResolvedValue(remote(0, 0, past()))

    await expect(cleanAndRecoverStaleMintOps()).resolves.toEqual({ recovered: 0, abandoned: 1, failed: 0, skipped: 0 })
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(mocks.abandonMintQuote.mock.invocationCallOrder[0])
    expect(mocks.abandonMintQuote).toHaveBeenCalledWith(MINT, 'q1')
  })

  it('keeps the op and counts skipped when the refresh fails', async () => {
    mocks.manager.ops.mint.listPending.mockResolvedValue([staleOp()])
    refresh.mockRejectedValue(new Error('mint unreachable'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(cleanAndRecoverStaleMintOps()).resolves.toMatchObject({ abandoned: 0, skipped: 1 })
    expect(mocks.abandonMintQuote).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('a young op whose recovery says "not paid" is only abandoned after the same remote check', async () => {
    const young = { ...staleOp(), createdAt: Date.now() - 1000 }
    mocks.manager.ops.mint.listPending.mockResolvedValue([young])
    mocks.mintAndReceive.mockRejectedValue(new Error('Quote not paid'))
    refresh.mockResolvedValue(remote(21, 0, future())) // actually PAID remotely

    await expect(cleanAndRecoverStaleMintOps()).resolves.toMatchObject({ abandoned: 0, skipped: 1 })
    expect(mocks.abandonMintQuote).not.toHaveBeenCalled()
  })

  it.each([
    ['a stale onchain op', { createdAt: Date.now() - 2 * DAY }],
    ['a young onchain op', { createdAt: Date.now() - 1000 }],
    ['a bolt12 op', { createdAt: Date.now() - 2 * DAY, method: 'bolt12' }],
  ])('only bolt11 (or legacy method-less) ops are considered: %s is skipped entirely and not counted', async (_name, overrides) => {
    mocks.manager.ops.mint.listPending.mockResolvedValue([{ ...staleOp('on1'), method: 'onchain', ...overrides }])
    refresh.mockResolvedValue(remote(0, 0, past())) // would be abandonable if it were considered

    await expect(cleanAndRecoverStaleMintOps()).resolves.toEqual({ recovered: 0, abandoned: 0, failed: 0, skipped: 0 })
    expect(refresh).not.toHaveBeenCalled()
    expect(mocks.mintAndReceive).not.toHaveBeenCalled()
    expect(mocks.abandonMintQuote).not.toHaveBeenCalled()
  })

  it('a legacy op without a method field is still processed as bolt11', async () => {
    mocks.manager.ops.mint.listPending.mockResolvedValue([{ ...staleOp('legacy'), method: undefined }])
    refresh.mockResolvedValue(remote(0, 0, past()))

    await expect(cleanAndRecoverStaleMintOps()).resolves.toEqual({ recovered: 0, abandoned: 1, failed: 0, skipped: 0 })
    expect(mocks.abandonMintQuote).toHaveBeenCalledExactlyOnceWith(MINT, 'legacy')
  })

  it('a bolt11 op next to an onchain op is still processed', async () => {
    mocks.manager.ops.mint.listPending.mockResolvedValue([{ ...staleOp('on1'), method: 'onchain' }, staleOp('b1')])
    refresh.mockResolvedValue(remote(0, 0, past()))

    await expect(cleanAndRecoverStaleMintOps()).resolves.toEqual({ recovered: 0, abandoned: 1, failed: 0, skipped: 0 })
    expect(mocks.abandonMintQuote).toHaveBeenCalledExactlyOnceWith(MINT, 'b1')
  })

  it('returns the full result shape (incl. skipped) when nothing is pending', async () => {
    mocks.manager.ops.mint.listPending.mockResolvedValue([])

    await expect(cleanAndRecoverStaleMintOps()).resolves.toEqual({ recovered: 0, abandoned: 0, failed: 0, skipped: 0 })
  })
})

describe('sweepStalePreparedOps', () => {
  it('cancels stale prepared melts of every method, an onchain one included (they hold reserved proofs and cannot be reused)', async () => {
    mocks.manager.ops.send.listPrepared.mockResolvedValue([])
    mocks.manager.ops.melt.listPrepared.mockResolvedValue([
      { id: 'onchain-1', method: 'onchain', updatedAt: 0 },
      { id: 'bolt11-1', method: 'bolt11', updatedAt: 0 },
      { id: 'fresh', method: 'onchain', updatedAt: Date.now() + 60_000 },
    ])
    mocks.manager.ops.melt.cancel.mockResolvedValue(undefined)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await sweepStalePreparedOps()

    expect(mocks.manager.ops.melt.cancel.mock.calls.map(([id]) => id)).toEqual(['onchain-1', 'bolt11-1'])
    warn.mockRestore()
  })
})
