/**
 * coco-core 2.x returns SDK `Amount` objects. cashu-backend must flatten them to
 * plain numbers (.toNumber(), guarded by Number.isSafeInteger) right after the SDK
 * call, so nothing inward ever sees an SDK Amount.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  manager: {
    mint: {
      getAllMints: vi.fn(),
      addMint: vi.fn(),
      trustMint: vi.fn(),
      untrustMint: vi.fn(),
    },
    wallet: { balances: { byMint: vi.fn() } },
    quotes: { melt: { create: vi.fn() } },
    ops: {
      receive: { prepare: vi.fn(), execute: vi.fn(), cancel: vi.fn() },
      send: { prepare: vi.fn() },
      melt: { prepare: vi.fn(), execute: vi.fn() },
    },
  },
  getCocoManager: vi.fn(),
  getPendingMintQuotes: vi.fn(),
  getTokenMetadata: vi.fn(),
}))

vi.mock('@/modules/cashu/internal/coco-sdk', () => ({
  getCocoManager: mocks.getCocoManager,
  getPendingMintQuotes: mocks.getPendingMintQuotes,
}))

vi.mock('@cashu/cashu-ts', () => ({ getTokenMetadata: mocks.getTokenMetadata }))

vi.mock('@cashu/coco-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@cashu/coco-core')>()
  return { ...actual }
})

import {
  estimateReceiveFee,
  executeMelt,
  getActivePendingQuotes,
  getBalances,
  prepareMelt,
  prepareSend,
  receiveToken,
} from '@/modules/cashu/internal/cashu-backend'

/** Stand-in for the SDK Amount: only toNumber() is usable; any implicit coercion throws. */
function fakeAmount(n: number) {
  return {
    toNumber: () => n,
    valueOf: () => {
      throw new Error('SDK Amount leaked into arithmetic')
    },
  }
}

const UNSAFE = Number.MAX_SAFE_INTEGER + 2
const MINT = 'https://source.mint'

describe('cashu-backend SDK Amount boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getCocoManager.mockResolvedValue(mocks.manager)
    mocks.getTokenMetadata.mockReturnValue({ mint: MINT })
    mocks.manager.mint.getAllMints.mockResolvedValue([{ mintUrl: MINT, trusted: true }])
    mocks.manager.mint.addMint.mockResolvedValue(undefined)
    mocks.manager.ops.receive.execute.mockResolvedValue(undefined)
    mocks.manager.ops.receive.cancel.mockResolvedValue(undefined)
  })

  describe('receiveToken', () => {
    it('returns plain-number net amount and fee', async () => {
      mocks.manager.ops.receive.prepare.mockResolvedValue({
        id: 'op', mintUrl: MINT, amount: fakeAmount(100), fee: fakeAmount(3),
      })

      const result = await receiveToken('cashuB...')

      expect(result).toMatchObject({ amount: 97, fee: 3, unit: 'sat' })
      expect(typeof result.amount).toBe('number')
      expect(typeof result.fee).toBe('number')
    })

    it('still rejects with RedeemFeeTooHigh when fee consumes the amount', async () => {
      mocks.manager.ops.receive.prepare.mockResolvedValue({
        id: 'op', mintUrl: MINT, amount: fakeAmount(5), fee: fakeAmount(5),
      })

      await expect(receiveToken('cashuB...')).rejects.toMatchObject({ code: 'REDEEM_FEE_TOO_HIGH' })
      expect(mocks.manager.ops.receive.execute).not.toHaveBeenCalled()
    })

    it('rejects an unsafe-integer amount before executing', async () => {
      mocks.manager.ops.receive.prepare.mockResolvedValue({
        id: 'op', mintUrl: MINT, amount: fakeAmount(UNSAFE), fee: fakeAmount(0),
      })

      await expect(receiveToken('cashuB...')).rejects.toBeDefined()
      expect(mocks.manager.ops.receive.execute).not.toHaveBeenCalled()
    })
  })

  describe('estimateReceiveFee', () => {
    it('returns plain-number gross, fee and net', async () => {
      mocks.manager.ops.receive.prepare.mockResolvedValue({
        id: 'op', mintUrl: MINT, amount: fakeAmount(100), fee: fakeAmount(2),
      })

      const result = await estimateReceiveFee('cashuB...')

      expect(result).toMatchObject({ grossAmount: 100, fee: 2, netAmount: 98 })
      expect(mocks.manager.ops.receive.cancel).toHaveBeenCalledWith('op')
    })

    it('rejects a non-integer fee', async () => {
      mocks.manager.ops.receive.prepare.mockResolvedValue({
        id: 'op', mintUrl: MINT, amount: fakeAmount(100), fee: fakeAmount(1.5),
      })

      await expect(estimateReceiveFee('cashuB...')).rejects.toBeDefined()
    })
  })

  describe('prepareSend', () => {
    it('returns a plain-number fee', async () => {
      mocks.manager.ops.send.prepare.mockResolvedValue({ id: 'send-1', fee: fakeAmount(4), needsSwap: true })

      const result = await prepareSend({ mintUrl: MINT, amount: 50 })

      expect(result).toEqual({ operationId: 'send-1', fee: 4, needsSwap: true })
    })

    it('passes a plain number to the SDK, not an Amount', async () => {
      mocks.manager.ops.send.prepare.mockResolvedValue({ id: 's', fee: fakeAmount(0), needsSwap: false })

      await prepareSend({ mintUrl: MINT, amount: 50 })

      expect(mocks.manager.ops.send.prepare).toHaveBeenCalledWith(expect.objectContaining({ amount: 50 }))
    })

    it('flattens the spendable balance into InsufficientBalance details', async () => {
      mocks.manager.ops.send.prepare.mockRejectedValue(new Error('Not enough proofs to send'))
      mocks.manager.wallet.balances.byMint.mockResolvedValue({ [MINT]: { spendable: fakeAmount(30) } })

      await expect(prepareSend({ mintUrl: MINT, amount: 50 })).rejects.toMatchObject({
        code: 'INSUFFICIENT_BALANCE',
        required: 50,
        available: 30,
      })
    })
  })

  describe('melt', () => {
    it('prepareMelt returns plain-number amount, fee_reserve and swap_fee', async () => {
      mocks.manager.quotes.melt.create.mockResolvedValue({ quoteId: 'q' })
      mocks.manager.ops.melt.prepare.mockResolvedValue({
        id: 'melt-1', quoteId: 'q', unit: 'sat',
        amount: fakeAmount(1000), fee_reserve: fakeAmount(10), swap_fee: fakeAmount(1),
      })

      const result = await prepareMelt(MINT, 'lnbc1...')

      expect(result).toEqual({
        operationId: 'melt-1', quoteId: 'q', amount: 1000, fee_reserve: 10, swap_fee: 1, unit: 'sat',
      })
      expect(mocks.manager.quotes.melt.create).toHaveBeenCalledWith({
        mintUrl: MINT, method: 'bolt11', methodData: { invoice: 'lnbc1...' },
      })
      expect(mocks.manager.ops.melt.prepare).toHaveBeenCalledWith({
        quote: { mintUrl: MINT, quoteId: 'q', method: 'bolt11' },
      })
    })

    it('prepareMelt rejects an unsafe-integer fee_reserve', async () => {
      mocks.manager.quotes.melt.create.mockResolvedValue({ quoteId: 'q' })
      mocks.manager.ops.melt.prepare.mockResolvedValue({
        id: 'melt-1', quoteId: 'q', unit: 'sat',
        amount: fakeAmount(1000), fee_reserve: fakeAmount(UNSAFE), swap_fee: fakeAmount(0),
      })

      await expect(prepareMelt(MINT, 'lnbc1...')).rejects.toBeDefined()
    })

    it('a normal 0-sat effectiveFee survives as 0 (not dropped as falsy)', async () => {
      mocks.manager.ops.melt.execute.mockResolvedValue({
        state: 'finalized',
        finalizedData: { preimage: 'pre' },
        effectiveFee: fakeAmount(0),
        changeAmount: fakeAmount(0),
      })

      const result = await executeMelt('melt-1')

      expect(result.effectiveFee).toBe(0)
      expect(result.changeAmount).toBe(0)
    })

    it('executeMelt returns plain-number effectiveFee and changeAmount when finalized', async () => {
      mocks.manager.ops.melt.execute.mockResolvedValue({
        state: 'finalized',
        finalizedData: { preimage: 'pre' },
        effectiveFee: fakeAmount(7),
        changeAmount: fakeAmount(3),
      })

      const result = await executeMelt('melt-1')

      expect(result).toMatchObject({ state: 'finalized', preimage: 'pre', effectiveFee: 7, changeAmount: 3 })
    })

    it('executeMelt leaves fee fields undefined when not finalized', async () => {
      mocks.manager.ops.melt.execute.mockResolvedValue({ state: 'pending' })

      const result = await executeMelt('melt-1')

      expect(result.effectiveFee).toBeUndefined()
      expect(result.changeAmount).toBeUndefined()
    })
  })

  describe('queries', () => {
    it('getBalances flattens spendable per mint', async () => {
      mocks.manager.wallet.balances.byMint.mockResolvedValue({
        'https://a.mint': { spendable: fakeAmount(10) },
        'https://b.mint': { spendable: fakeAmount(0) },
      })

      await expect(getBalances()).resolves.toEqual({ 'https://a.mint': 10, 'https://b.mint': 0 })
    })

    it('getBalances rejects an unsafe-integer balance', async () => {
      mocks.manager.wallet.balances.byMint.mockResolvedValue({ 'https://a.mint': { spendable: fakeAmount(UNSAFE) } })

      await expect(getBalances()).rejects.toBeDefined()
    })

    it('getActivePendingQuotes flattens quote amounts', async () => {
      mocks.getPendingMintQuotes.mockResolvedValue([
        { quote: 'q1', mintUrl: MINT, amount: fakeAmount(21), request: 'lnbc', expiry: 0 },
      ])

      await expect(getActivePendingQuotes()).resolves.toEqual([
        { quoteId: 'q1', mintUrl: MINT, amount: 21, invoice: 'lnbc', expiry: 0 },
      ])
    })
  })
})
