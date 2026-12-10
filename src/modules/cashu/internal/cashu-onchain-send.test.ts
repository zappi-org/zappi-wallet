import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const manager = {
    quotes: { melt: { create: vi.fn(), get: vi.fn() } },
    ops: { melt: { prepare: vi.fn(), execute: vi.fn(), get: vi.fn(), refresh: vi.fn(), cancel: vi.fn(), reclaim: vi.fn() } },
    mint: { checkPaymentMethodCapability: vi.fn(), getAllMints: vi.fn(), addMint: vi.fn(), trustMint: vi.fn() },
  }
  return { manager, getCocoManager: vi.fn() }
})

vi.mock('./coco-sdk', () => ({ getCocoManager: mocks.getCocoManager, getPendingMintQuotes: vi.fn() }))
vi.mock('@cashu/cashu-ts', () => ({ getTokenMetadata: vi.fn() }))

import { Amount } from '@cashu/coco-core'
import { InsufficientBalanceError, OnchainSendQuoteExpiredError } from '@/core/errors'
import { ProofValidationError } from '@cashu/coco-core'
import {
  cancelOnchainMelt,
  createOnchainMeltQuote,
  executeOnchainMelt,
  getOnchainMeltState,
  getOnchainSendSupport,
  prepareOnchainMelt,
} from './cashu-onchain-send'

const { manager } = mocks
const MINT = 'https://mint.example'
const ADDRESS = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'
const EXPIRY_SECONDS = 1_796_874_459 // the SDK reports quote.expiry in protocol seconds
const UNSAFE = 2n ** 60n
const OUTPOINT = '64c5b56cec8de37451449955c80805c23e6474bbcbb39fad957f6376e75e13fc:0'
const sats = (n: number | bigint) => Amount.from(n as number)

/** A coco onchain melt quote as the SDK returns it. */
const makeQuote = (o: Record<string, unknown> = {}) => ({
  mintUrl: MINT, method: 'onchain', quoteId: 'q1', quote: 'q1', state: 'UNPAID', request: ADDRESS, amount: sats(30_000), unit: 'sat',
  expiry: EXPIRY_SECONDS, createdAt: 1_000, updatedAt: 2_000,
  fee_options: [{ fee_index: 0, fee_reserve: sats(14_534), estimated_blocks: 1 }], ...o,
})
/** A coco melt operation (default: pending). Deliberately without inputAmount/changeAmount. */
const makeOp = (o: Record<string, unknown> = {}) => ({
  id: 'op1', mintUrl: MINT, method: 'onchain', state: 'pending', quoteId: 'q1', unit: 'sat', amount: sats(30_000), fee_reserve: sats(14_534), ...o,
})
const finalized = (o: Record<string, unknown> = {}) => makeOp({ state: 'finalized', finalizedData: { outpoint: OUTPOINT }, effectiveFee: sats(11_000), ...o })

beforeEach(() => {
  vi.resetAllMocks()
  mocks.getCocoManager.mockResolvedValue(manager)
  manager.mint.getAllMints.mockResolvedValue([{ mintUrl: MINT, trusted: true }])
  manager.quotes.melt.create.mockResolvedValue(makeQuote())
  manager.quotes.melt.get.mockResolvedValue(null)
  manager.ops.melt.get.mockResolvedValue(makeOp())
  manager.ops.melt.cancel.mockResolvedValue(undefined)
})

describe('getOnchainSendSupport', () => {
  const capability = (o: Record<string, unknown> = {}) => ({ supported: true, disabled: false, nut: 5, method: 'onchain', unit: 'sat', operation: 'melt', ...o })

  it('asks for the melt capability of the onchain method in sat', async () => {
    manager.mint.checkPaymentMethodCapability.mockResolvedValue(capability({ minAmount: '546', maxAmount: '500000' }))
    await getOnchainSendSupport(MINT)
    expect(manager.mint.checkPaymentMethodCapability).toHaveBeenCalledExactlyOnceWith({ mintUrl: MINT, operation: 'melt', method: 'onchain', unit: 'sat' })
  })

  it.each<[string, Record<string, unknown>, number | null, number | null]>([
    ['min and max strings are parsed', { minAmount: '546', maxAmount: '500000' }, 546, 500_000],
    ['missing limits are null', {}, null, null],
    ['only a max', { maxAmount: '500000' }, null, 500_000],
    ['an unsafe limit is null', { minAmount: '546', maxAmount: '9007199254740993' }, 546, null],
    ['an unparsable limit is null', { minAmount: 'abc', maxAmount: '' }, null, null],
    ['a fractional limit is null', { minAmount: '1.5', maxAmount: '500000' }, null, 500_000],
    ['SDK Amount objects are parsed', { minAmount: { toNumber: () => 546 }, maxAmount: { toNumber: () => 500_000 } }, 546, 500_000],
    ['an unsafe Amount object is null', { minAmount: { toNumber: () => 546 }, maxAmount: { toNumber: () => 2 ** 60 } }, 546, null],
  ])('supported: %s', async (_name, extra, minSats, maxSats) => {
    manager.mint.checkPaymentMethodCapability.mockResolvedValue(capability(extra))
    await expect(getOnchainSendSupport(MINT)).resolves.toStrictEqual({ supported: true, minSats, maxSats })
  })

  it.each([
    ['supported false', capability({ supported: false })],
    ['disabled', capability({ supported: false, disabled: true, reason: 'disabled' })],
  ])('%s -> not supported', async (_name, result) => {
    manager.mint.checkPaymentMethodCapability.mockResolvedValue(result)
    await expect(getOnchainSendSupport(MINT)).resolves.toMatchObject({ supported: false })
  })

  it('an unreachable mint -> not supported, warned with the [Onchain] prefix and no address, never thrown', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    manager.mint.checkPaymentMethodCapability.mockRejectedValue(new Error('offline'))
    await expect(getOnchainSendSupport(MINT)).resolves.toStrictEqual({ supported: false, minSats: null, maxSats: null })
    expect(String(warn.mock.calls.flat()[0])).toContain('[Onchain]')
    warn.mockRestore()
  })
})

describe('createOnchainMeltQuote', () => {
  it('creates the onchain melt quote and maps it to a plain record', async () => {
    const record = await createOnchainMeltQuote(MINT, ADDRESS, 30_000)
    const [input] = manager.quotes.melt.create.mock.calls[0]
    expect(input).toMatchObject({ mintUrl: MINT, method: 'onchain', methodData: { address: ADDRESS } })
    expect(sats(input.methodData.amountSats).toNumber()).toBe(30_000)
    expect(record).toStrictEqual({
      quoteId: 'q1', mintUrl: MINT, address: ADDRESS, amountSats: 30_000,
      feeOptions: [{ feeIndex: 0, feeReserveSats: 14_534, estimatedBlocks: 1 }],
      expiresAtMs: EXPIRY_SECONDS * 1000,
    })
  })

  it.each<[string, unknown, number | null]>([
    ['seconds become milliseconds', EXPIRY_SECONDS, EXPIRY_SECONDS * 1000],
    ['null expiry stays null', null, null],
    ['undefined expiry is null', undefined, null],
  ])('expiry: %s', async (_name, expiry, expected) => {
    manager.quotes.melt.create.mockResolvedValue(makeQuote({ expiry }))
    expect((await createOnchainMeltQuote(MINT, ADDRESS, 30_000)).expiresAtMs).toBe(expected)
  })

  it('keeps several fee options in order', async () => {
    manager.quotes.melt.create.mockResolvedValue(makeQuote({
      fee_options: [
        { fee_index: 2, fee_reserve: sats(900), estimated_blocks: 1 },
        { fee_index: 0, fee_reserve: sats(300), estimated_blocks: 6 },
      ],
    }))
    expect((await createOnchainMeltQuote(MINT, ADDRESS, 30_000)).feeOptions).toStrictEqual([
      { feeIndex: 2, feeReserveSats: 900, estimatedBlocks: 1 },
      { feeIndex: 0, feeReserveSats: 300, estimatedBlocks: 6 },
    ])
  })

  it('an unsafe fee never ends up in the record (skipped or rejected)', async () => {
    manager.quotes.melt.create.mockResolvedValue(makeQuote({
      fee_options: [{ fee_index: 0, fee_reserve: sats(UNSAFE), estimated_blocks: 1 }, { fee_index: 1, fee_reserve: sats(300), estimated_blocks: 3 }],
    }))
    const outcome = await createOnchainMeltQuote(MINT, ADDRESS, 30_000).catch(() => 'rejected' as const)
    if (outcome !== 'rejected') expect(outcome.feeOptions.every((o) => Number.isSafeInteger(o.feeReserveSats) && o.feeReserveSats < 2 ** 53)).toBe(true)
  })

  it('backend errors propagate unchanged', async () => {
    const boom = Object.assign(new Error('Payment backend error'), { name: 'MintOperationError', status: 400, code: 50000 })
    manager.quotes.melt.create.mockRejectedValue(boom)
    await expect(createOnchainMeltQuote(MINT, ADDRESS, 30_000)).rejects.toBe(boom)
  })
})

describe('prepareOnchainMelt', () => {
  it('prepares with the onchain quote ref (method is REQUIRED) and the fee index, and returns plain numbers', async () => {
    manager.ops.melt.prepare.mockResolvedValue(makeOp({ id: 'op9', state: 'prepared' }))
    await expect(prepareOnchainMelt(MINT, 'q1', 0)).resolves.toStrictEqual({ operationId: 'op9', feeReserveSats: 14_534, amountSats: 30_000 })
    expect(manager.ops.melt.prepare).toHaveBeenCalledExactlyOnceWith({ quote: { mintUrl: MINT, quoteId: 'q1', method: 'onchain' }, feeIndex: 0 })
  })

  it('passes a non-zero fee index through', async () => {
    manager.ops.melt.prepare.mockResolvedValue(makeOp({ state: 'prepared' }))
    await prepareOnchainMelt(MINT, 'q1', 3)
    expect(manager.ops.melt.prepare.mock.calls[0][0].feeIndex).toBe(3)
  })

  it.each([['CashuMint: quote is expired'], ['Melt quote q1: quote is expired (code 20007)']])('the SDK expired-quote error "%s" becomes OnchainSendQuoteExpiredError', async (message) => {
    manager.ops.melt.prepare.mockRejectedValue(new Error(message))
    const error = await prepareOnchainMelt(MINT, 'q1', 0).catch((e) => e)
    expect(error).toBeInstanceOf(OnchainSendQuoteExpiredError)
    expect(error.message).not.toContain(ADDRESS)
  })

  it('the SDK shortfall (ProofValidationError "Not enough proofs to send") becomes InsufficientBalanceError with the cause kept', async () => {
    const cause = new ProofValidationError('Not enough proofs to send')
    manager.ops.melt.prepare.mockRejectedValue(cause)
    const error = await prepareOnchainMelt(MINT, 'q1', 0).catch((e) => e)
    expect(error).toBeInstanceOf(InsufficientBalanceError)
    expect(error.cause).toBe(cause)
  })

  it('the expired-quote translation is checked before the shortfall mapping', async () => {
    manager.ops.melt.prepare.mockRejectedValue(new ProofValidationError('quote is expired; Not enough proofs'))
    await expect(prepareOnchainMelt(MINT, 'q1', 0)).rejects.toBeInstanceOf(OnchainSendQuoteExpiredError)
  })

  it.each([['already tracked'], ['mint exploded']])('the SDK error "%s" propagates unchanged', async (message) => {
    const boom = new Error(message)
    manager.ops.melt.prepare.mockRejectedValue(boom)
    await expect(prepareOnchainMelt(MINT, 'q1', 0)).rejects.toBe(boom)
  })

  it('an unsafe amount is rejected, not rounded', async () => {
    manager.ops.melt.prepare.mockResolvedValue(makeOp({ state: 'prepared', fee_reserve: sats(UNSAFE) }))
    await expect(prepareOnchainMelt(MINT, 'q1', 0)).rejects.toThrow()
  })
})

describe('executeOnchainMelt', () => {
  it.each<[string, Record<string, unknown>, object]>([
    ['pending', makeOp(), { state: 'pending' }],
    ['executing', makeOp({ state: 'executing' }), { state: 'executing' }],
    ['finalized carries outpoint and effective fee', finalized(), { state: 'finalized', outpoint: OUTPOINT, effectiveFeeSats: 11_000 }],
    ['failed carries the error', makeOp({ state: 'failed', error: 'melt failed' }), { state: 'failed', error: 'melt failed' }],
    ['rolled_back', makeOp({ state: 'rolled_back' }), { state: 'rolled_back' }],
  ])('returned %s', async (_name, op, expected) => {
    manager.ops.melt.execute.mockResolvedValue(op)
    expect(await executeOnchainMelt('op1')).toMatchObject(expected)
    expect(manager.ops.melt.execute).toHaveBeenCalledExactlyOnceWith('op1')
    expect(manager.ops.melt.cancel).not.toHaveBeenCalled()
  })

  it('a throw while the op is still prepared cancels it (balance restored) and rethrows the original error', async () => {
    const boom = new Error('mint unreachable')
    manager.ops.melt.execute.mockRejectedValue(boom)
    manager.ops.melt.get.mockResolvedValue(makeOp({ state: 'prepared' }))
    await expect(executeOnchainMelt('op1')).rejects.toBe(boom)
    expect(manager.ops.melt.cancel).toHaveBeenCalledOnce()
    expect(manager.ops.melt.cancel.mock.calls[0][0]).toBe('op1')
    expect(manager.ops.melt.reclaim).not.toHaveBeenCalled()
  })

  it('a failing cancel is warned about ([Onchain] prefix), swallowed, and the original error still surfaces', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const boom = new Error('mint unreachable')
    const cancelError = new Error('db closed')
    manager.ops.melt.execute.mockRejectedValue(boom)
    manager.ops.melt.get.mockResolvedValue(makeOp({ state: 'prepared' }))
    manager.ops.melt.cancel.mockRejectedValue(cancelError)
    await expect(executeOnchainMelt('op1')).rejects.toBe(boom)
    expect(warn).toHaveBeenCalledWith('[Onchain] cancel after failed execute failed:', cancelError)
    warn.mockRestore()
  })

  it.each(['pending', 'executing', 'finalized', 'failed', 'rolled_back'])('a throw but the op is %s: that state is returned (a started melt is never lost), nothing cancelled', async (state) => {
    manager.ops.melt.execute.mockRejectedValue(new Error('timeout'))
    manager.ops.melt.get.mockResolvedValue(state === 'finalized' ? finalized() : makeOp({ state }))
    await expect(executeOnchainMelt('op1')).resolves.toMatchObject({ state })
    expect(manager.ops.melt.cancel).not.toHaveBeenCalled()
    expect(manager.ops.melt.reclaim).not.toHaveBeenCalled()
  })

  describe('read-back failure after a throw (a started melt is never reported failed)', () => {
    beforeEach(() => {
      manager.ops.melt.execute.mockRejectedValue(new Error('timeout'))
    })

    it('get throws every time -> retried once, then {state: pending}; nothing cancelled', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      manager.ops.melt.get.mockRejectedValue(new Error('IndexedDB closed'))
      await expect(executeOnchainMelt('op1')).resolves.toMatchObject({ state: 'pending' })
      expect(manager.ops.melt.get).toHaveBeenCalledTimes(2)
      expect(manager.ops.melt.cancel).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalled()
      warn.mockRestore()
    })

    it('get throws once then answers -> the real state is used', async () => {
      manager.ops.melt.get.mockRejectedValueOnce(new Error('blip')).mockResolvedValueOnce(finalized())
      await expect(executeOnchainMelt('op1')).resolves.toMatchObject({ state: 'finalized', outpoint: OUTPOINT })
      expect(manager.ops.melt.get).toHaveBeenCalledTimes(2)
    })

    it('get throws once then reports prepared -> still cancelled and the original error rethrown', async () => {
      const boom = new Error('timeout')
      manager.ops.melt.execute.mockRejectedValue(boom)
      manager.ops.melt.get.mockRejectedValueOnce(new Error('blip')).mockResolvedValueOnce(makeOp({ state: 'prepared' }))
      await expect(executeOnchainMelt('op1')).rejects.toBe(boom)
      expect(manager.ops.melt.cancel).toHaveBeenCalledOnce()
    })
  })

  it('a throw and an unknown operation rethrows the original error', async () => {
    const boom = new Error('timeout')
    manager.ops.melt.execute.mockRejectedValue(boom)
    manager.ops.melt.get.mockResolvedValue(null)
    await expect(executeOnchainMelt('op1')).rejects.toBe(boom)
    expect(manager.ops.melt.cancel).not.toHaveBeenCalled()
  })
})

describe('getOnchainMeltState', () => {
  it('refresh:false is a local read (no remote check)', async () => {
    await expect(getOnchainMeltState('op1', { refresh: false })).resolves.toMatchObject({ state: 'pending' })
    expect(manager.ops.melt.get).toHaveBeenCalledWith('op1')
    expect(manager.ops.melt.refresh).not.toHaveBeenCalled()
  })

  it('refresh:true asks the mint (ops.melt.refresh)', async () => {
    manager.ops.melt.refresh.mockResolvedValue(makeOp({ state: 'pending' }))
    await expect(getOnchainMeltState('op1', { refresh: true })).resolves.toMatchObject({ state: 'pending' })
    expect(manager.ops.melt.refresh).toHaveBeenCalledExactlyOnceWith('op1')
  })

  describe('outpoint and effective fee', () => {
    it('finalized: outpoint from op.finalizedData (raw string) and the effective fee in sats; the quote is not consulted', async () => {
      manager.ops.melt.get.mockResolvedValue(finalized())
      await expect(getOnchainMeltState('op1', { refresh: false })).resolves.toMatchObject({ state: 'finalized', outpoint: OUTPOINT, effectiveFeeSats: 11_000 })
      expect(manager.quotes.melt.get).not.toHaveBeenCalled()
    })

    it('finalized without finalizedData: outpoint falls back to the quote', async () => {
      manager.ops.melt.get.mockResolvedValue(finalized({ finalizedData: undefined }))
      manager.quotes.melt.get.mockResolvedValue(makeQuote({ state: 'PAID', outpoint: 'fallbacktx:1' }))
      await expect(getOnchainMeltState('op1', { refresh: false })).resolves.toMatchObject({ outpoint: 'fallbacktx:1' })
      expect(manager.quotes.melt.get).toHaveBeenCalledWith({ mintUrl: MINT, quoteId: 'q1' })
    })

    it('finalized with no outpoint anywhere: undefined', async () => {
      manager.ops.melt.get.mockResolvedValue(finalized({ finalizedData: undefined }))
      manager.quotes.melt.get.mockResolvedValue(makeQuote({ state: 'PAID' }))
      expect((await getOnchainMeltState('op1', { refresh: false })).outpoint).toBeUndefined()
    })

    it('finalized without an effective fee: undefined', async () => {
      manager.ops.melt.get.mockResolvedValue(finalized({ effectiveFee: undefined }))
      expect((await getOnchainMeltState('op1', { refresh: false })).effectiveFeeSats).toBeUndefined()
    })

    it.each(['pending', 'executing', 'prepared', 'failed', 'rolled_back'])('%s: no effective fee, even if the record carries one', async (state) => {
      manager.ops.melt.get.mockResolvedValue(makeOp({ state, effectiveFee: sats(11_000) }))
      expect((await getOnchainMeltState('op1', { refresh: false })).effectiveFeeSats).toBeUndefined()
    })

    it('an unsafe effective fee is rejected, not rounded', async () => {
      manager.ops.melt.get.mockResolvedValue(finalized({ effectiveFee: sats(UNSAFE) }))
      await expect(getOnchainMeltState('op1', { refresh: false })).rejects.toThrow()
    })
  })

  it.each<[string, Record<string, unknown>, object]>([
    ['failed', { state: 'failed', error: 'melt failed' }, { state: 'failed', error: 'melt failed' }],
    ['rolled_back', { state: 'rolled_back', error: 'probe' }, { state: 'rolled_back', error: 'probe' }],
    ['prepared', { state: 'prepared' }, { state: 'prepared' }],
  ])('%s state and error are passed on', async (_name, overrides, expected) => {
    manager.ops.melt.get.mockResolvedValue(makeOp(overrides))
    expect(await getOnchainMeltState('op1', { refresh: false })).toMatchObject(expected)
  })
})

describe('cancelOnchainMelt', () => {
  it('cancels a prepared op (once, with the reason) and reports true', async () => {
    manager.ops.melt.get.mockResolvedValue(makeOp({ state: 'prepared' }))
    await expect(cancelOnchainMelt('op1', 'user_cancelled')).resolves.toBe(true)
    expect(manager.ops.melt.cancel).toHaveBeenCalledExactlyOnceWith('op1', 'user_cancelled')
  })

  it.each(['pending', 'executing', 'finalized', 'failed', 'rolled_back'])('a %s op is left alone: false, no cancel, never reclaim', async (state) => {
    manager.ops.melt.get.mockResolvedValue(makeOp({ state }))
    await expect(cancelOnchainMelt('op1', 'x')).resolves.toBe(false)
    expect(manager.ops.melt.cancel).not.toHaveBeenCalled()
    expect(manager.ops.melt.reclaim).not.toHaveBeenCalled()
  })

  it('an unknown op is false', async () => {
    manager.ops.melt.get.mockResolvedValue(null)
    await expect(cancelOnchainMelt('nope', 'x')).resolves.toBe(false)
    expect(manager.ops.melt.cancel).not.toHaveBeenCalled()
  })
})
