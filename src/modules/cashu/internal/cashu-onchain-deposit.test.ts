import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const manager = {
    quotes: { mint: { create: vi.fn(), listPending: vi.fn(), refresh: vi.fn() } },
    ops: { mint: { prepare: vi.fn(), execute: vi.fn(), listByQuote: vi.fn() } },
    mint: { checkPaymentMethodCapability: vi.fn(), getAllMints: vi.fn(), addMint: vi.fn(), trustMint: vi.fn() },
    on: vi.fn(),
  }
  return { manager, getCocoManager: vi.fn() }
})

vi.mock('./coco-sdk', () => ({ getCocoManager: mocks.getCocoManager, getPendingMintQuotes: vi.fn() }))
vi.mock('@cashu/cashu-ts', () => ({ getTokenMetadata: vi.fn() }))

import { Amount } from '@cashu/coco-core'
import {
  claimOnchainQuote,
  createOnchainQuote,
  isOnchainReceiveSupported,
  listOnchainClaims,
  listOnchainQuotes,
  onOnchainClaimed,
} from './cashu-onchain-deposit'

const { manager } = mocks
const MINT = 'https://mint.example'
const OTHER_MINT = 'https://other.example'
const ADDRESS = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'
const NOT_NORMALIZED = 'https://Mint.Example/'
const EXPIRY_SECONDS = 2_000_000 // the SDK reports quote.expiry in protocol seconds

/** A coco onchain mint quote; amounts are plain numbers here and wrapped in Amount. */
const makeQuote = ({ paid = 0, issued = 0, ...o }: Record<string, unknown> = {}) => ({
  mintUrl: MINT, method: 'onchain', quoteId: 'q1', request: ADDRESS, unit: 'sat', expiry: null, reusable: true,
  createdAt: 1_000, updatedAt: 2_000, amountPaid: Amount.from(paid as number), amountIssued: Amount.from(issued as number), ...o,
})
/** A coco mint operation (default: finalized onchain claim of 700 sats on q1). */
const makeOp = ({ sats = 700, ...o }: Record<string, unknown> = {}) => ({
  id: 'op1', method: 'onchain', state: 'finalized', mintUrl: MINT, quoteId: 'q1', request: ADDRESS, unit: 'sat',
  amount: Amount.from(sats as number), createdAt: 8_000, updatedAt: 9_000, ...o,
})
const claimRecord = (o: Record<string, unknown> = {}) => ({
  operationId: 'op1', quoteId: 'q1', mintUrl: MINT, request: ADDRESS, amount: 700, completedAt: 9_000, ...o,
})
const quoteRecord = (o: Record<string, unknown> = {}) => ({
  quoteId: 'q1', mintUrl: MINT, request: ADDRESS, createdAt: 1_000, expiry: null, amountPaid: 0, amountIssued: 0, ...o,
})
/** Make refresh() resolve each quote with the given amounts (default: unchanged zero quote). */
const refreshReturns = (paid: number, issued = 0) =>
  manager.quotes.mint.refresh.mockImplementation(async ({ quoteId }: { quoteId: string }) => makeQuote({ quoteId, paid, issued }))
const listPendingReturns = (...quotes: unknown[]) => manager.quotes.mint.listPending.mockResolvedValue(quotes)
const sats = (value: unknown) => Amount.from(value as number).toNumber()

beforeEach(() => {
  vi.resetAllMocks()
  mocks.getCocoManager.mockResolvedValue(manager)
  manager.mint.getAllMints.mockResolvedValue([{ mintUrl: MINT, trusted: true }])
  manager.quotes.mint.listPending.mockResolvedValue([])
  manager.ops.mint.listByQuote.mockResolvedValue([])
  refreshReturns(0)
})

describe('isOnchainReceiveSupported', () => {
  it.each([
    ['supported', { supported: true, disabled: false }, true],
    ['not supported', { supported: false, disabled: false, reason: 'method onchain does not support unit sat' }, false],
    ['disabled', { supported: false, disabled: true }, false],
  ])('%s => %s', async (_n, capability, expected) => {
    manager.mint.checkPaymentMethodCapability.mockResolvedValue(capability)
    expect(await isOnchainReceiveSupported(NOT_NORMALIZED)).toBe(expected)
    // coco's input is { mintUrl, operation, method, unit }: operation 'mint' selects NUT-04
    expect(manager.mint.checkPaymentMethodCapability).toHaveBeenCalledExactlyOnceWith({
      mintUrl: MINT, operation: 'mint', method: 'onchain', unit: 'sat',
    })
  })
  it('returns false (never throws) when the capability cannot be read', async () => {
    manager.mint.checkPaymentMethodCapability.mockRejectedValue(new Error('offline'))
    await expect(isOnchainReceiveSupported(MINT)).resolves.toBe(false)
  })
})

describe('createOnchainQuote', () => {
  it('creates an onchain quote for the normalized mint url without an amount', async () => {
    manager.quotes.mint.create.mockResolvedValue(makeQuote())
    await createOnchainQuote(NOT_NORMALIZED)
    expect(manager.quotes.mint.create.mock.calls[0][0]).toStrictEqual({ mintUrl: MINT, method: 'onchain' })
  })
  // coco expiry is in seconds; records use ms; no expiry (null/undefined) stays null
  it.each([
    ['seconds => ms', EXPIRY_SECONDS, EXPIRY_SECONDS * 1000],
    ['null', null, null],
    ['undefined', undefined, null],
  ])('maps the SDK quote to a plain record (expiry %s)', async (_n, expiry, expected) => {
    manager.quotes.mint.create.mockResolvedValue(makeQuote({ expiry, paid: 700, issued: 200 }))
    expect(await createOnchainQuote(MINT)).toStrictEqual(quoteRecord({ expiry: expected, amountPaid: 700, amountIssued: 200 }))
  })
  it('rejects when an amount does not fit a safe integer', async () => {
    manager.quotes.mint.create.mockResolvedValue(makeQuote({ amountPaid: Amount.from(BigInt(Number.MAX_SAFE_INTEGER) + 1n) }))
    await expect(createOnchainQuote(MINT)).rejects.toThrow()
  })
  describe('mint trust is ensured before the quote is created', () => {
    const CASES: [string, { mintUrl: string; trusted: boolean }[], 'addMint' | 'trustMint' | null][] = [
      ['unknown mint is added as trusted', [], 'addMint'],
      ['known untrusted mint is trusted', [{ mintUrl: MINT, trusted: false }], 'trustMint'],
      ['trusted mint is left alone', [{ mintUrl: MINT, trusted: true }], null],
    ]
    it.each(CASES)('%s', async (_n, mints, expected) => {
      manager.mint.getAllMints.mockResolvedValue(mints)
      manager.quotes.mint.create.mockResolvedValue(makeQuote())
      await createOnchainQuote(MINT)
      expect(manager.mint.addMint).toHaveBeenCalledTimes(expected === 'addMint' ? 1 : 0)
      expect(manager.mint.trustMint).toHaveBeenCalledTimes(expected === 'trustMint' ? 1 : 0)
      if (expected) {
        expect(manager.mint[expected].mock.invocationCallOrder[0]).toBeLessThan(manager.quotes.mint.create.mock.invocationCallOrder[0])
      }
    })
    it('does not create a quote when trusting the mint fails', async () => {
      manager.mint.getAllMints.mockResolvedValue([])
      manager.mint.addMint.mockRejectedValue(new Error('unreachable mint'))
      await expect(createOnchainQuote(MINT)).rejects.toThrow('unreachable mint')
      expect(manager.quotes.mint.create).not.toHaveBeenCalled()
    })
  })
})

describe('listOnchainQuotes', () => {
  beforeEach(() => {
    listPendingReturns(makeQuote({ quoteId: 'a' }), makeQuote({ quoteId: 'elsewhere', mintUrl: OTHER_MINT }), makeQuote({ quoteId: 'b', paid: 5 }))
  })
  it.each([MINT, NOT_NORMALIZED])('lists onchain quotes of the mint only (input %s), without refreshing', async (input) => {
    const list = await listOnchainQuotes(input, { refresh: false })
    expect(manager.quotes.mint.listPending).toHaveBeenCalledExactlyOnceWith({ method: 'onchain' })
    expect(list.map((q) => [q.quoteId, q.mintUrl, q.amountPaid])).toStrictEqual([['a', MINT, 0], ['b', MINT, 5]])
    expect(manager.quotes.mint.refresh).not.toHaveBeenCalled()
  })
  describe('refresh: true', () => {
    it('refreshes the mint quotes (not other mints) and returns the refreshed amounts', async () => {
      refreshReturns(900, 100)
      const list = await listOnchainQuotes(MINT, { refresh: true })
      expect(manager.quotes.mint.refresh.mock.calls.map(([i]) => i)).toStrictEqual([{ mintUrl: MINT, quoteId: 'a' }, { mintUrl: MINT, quoteId: 'b' }])
      expect(list.map((q) => [q.quoteId, q.amountPaid, q.amountIssued])).toStrictEqual([['a', 900, 100], ['b', 900, 100]])
    })
    it('skips fully claimed quotes (paid > 0 and paid === issued): the local record is returned', async () => {
      listPendingReturns(
        makeQuote({ quoteId: 'unused' }),
        makeQuote({ quoteId: 'claimed', paid: 700, issued: 700 }),
        makeQuote({ quoteId: 'partial', paid: 700, issued: 200 }),
        makeQuote({ quoteId: 'unclaimed', paid: 700 }),
      )
      refreshReturns(900, 100)
      const list = await listOnchainQuotes(MINT, { refresh: true })
      expect(manager.quotes.mint.refresh.mock.calls.map(([i]) => i.quoteId).sort()).toStrictEqual(['partial', 'unclaimed', 'unused'])
      expect(list.map((q) => [q.quoteId, q.amountPaid, q.amountIssued])).toStrictEqual([
        ['unused', 900, 100], ['claimed', 700, 700], ['partial', 900, 100], ['unclaimed', 900, 100],
      ])
    })
    it('skips quotes that are expired with nothing paid (nothing can arrive any more); null expiry and paid expired quotes are refreshed', async () => {
      const NOW = 5_000_000_000
      vi.spyOn(Date, 'now').mockReturnValue(NOW)
      const sec = (ms: number) => ms / 1000 // the SDK reports expiry in seconds
      listPendingReturns(
        makeQuote({ quoteId: 'expired-unpaid', expiry: sec(NOW - 1000) }),
        makeQuote({ quoteId: 'expires-now-unpaid', expiry: sec(NOW) }),
        makeQuote({ quoteId: 'expired-paid', expiry: sec(NOW - 1000), paid: 5 }),
        makeQuote({ quoteId: 'live-unpaid', expiry: sec(NOW + 1000) }),
        makeQuote({ quoteId: 'no-expiry' }),
      )
      const list = await listOnchainQuotes(MINT, { refresh: true })
      expect(manager.quotes.mint.refresh.mock.calls.map(([i]) => i.quoteId).sort()).toStrictEqual(['expired-paid', 'live-unpaid', 'no-expiry'])
      expect(list.map((q) => q.quoteId)).toStrictEqual(['expired-unpaid', 'expires-now-unpaid', 'expired-paid', 'live-unpaid', 'no-expiry'])
      vi.restoreAllMocks()
    })
    it('refreshes with bounded concurrency (at most 4 in flight, and 4 are used)', async () => {
      listPendingReturns(...Array.from({ length: 10 }, (_, i) => makeQuote({ quoteId: `q${i}` })))
      let inFlight = 0
      let maxInFlight = 0
      manager.quotes.mint.refresh.mockImplementation(async ({ quoteId }: { quoteId: string }) => {
        maxInFlight = Math.max(maxInFlight, ++inFlight)
        await new Promise((r) => setTimeout(r, 2))
        inFlight--
        return makeQuote({ quoteId, paid: 1 })
      })
      const list = await listOnchainQuotes(MINT, { refresh: true })
      expect(maxInFlight).toBe(4)
      expect(list.map((q) => [q.quoteId, q.amountPaid])).toStrictEqual(Array.from({ length: 10 }, (_, i) => [`q${i}`, 1]))
    })
    it('keeps the local record of a quote whose refresh failed and never rejects', async () => {
      manager.quotes.mint.refresh.mockImplementation(async ({ quoteId }: { quoteId: string }) => {
        if (quoteId === 'a') throw new Error('mint timeout')
        return makeQuote({ quoteId, paid: 900 })
      })
      const list = await listOnchainQuotes(MINT, { refresh: true })
      expect(list.map((q) => [q.quoteId, q.amountPaid])).toStrictEqual([['a', 0], ['b', 900]])
    })
  })
})

describe('claimOnchainQuote', () => {
  const preparedOp = makeOp({ state: 'pending' })
  beforeEach(() => {
    manager.ops.mint.prepare.mockResolvedValue(preparedOp)
    manager.ops.mint.execute.mockResolvedValue(makeOp())
  })
  // [name, amountPaid, amountIssued, sibling ops [state, sats], sats to prepare (null = claim nothing)]
  // Only init|pending|executing ops are in flight; finalized/failed ones are history.
  const CASES: [string, number, number, [string, number][], number | null][] = [
    ['all paid, nothing issued', 700, 0, [], 700],
    ['partially issued', 800, 100, [], 700],
    ['one sat', 1, 0, [], 1],
    ['large', 2_100_000_000_000_000, 100_000_000, [], 2_100_000_000_000_000 - 100_000_000],
    ['nothing paid', 0, 0, [], null],
    ['everything issued', 700, 700, [], null],
    ['issued exceeds paid', 500, 700, [], null],
    ['pending sibling covers everything', 500, 0, [['pending', 500]], null],
    ['pending sibling covers part', 800, 0, [['pending', 300]], 500],
    ['init sibling subtracts', 800, 0, [['init', 300]], 500],
    ['executing sibling subtracts', 800, 0, [['executing', 300]], 500],
    ['several in-flight siblings add up', 800, 100, [['pending', 300], ['init', 200]], 200],
    ['in-flight siblings exceed the rest', 800, 0, [['pending', 900]], null],
    ['finalized sibling does not subtract', 900, 200, [['finalized', 200]], 700],
    ['failed sibling does not subtract', 700, 0, [['failed', 700]], 700],
    ['history plus in-flight', 900, 200, [['finalized', 200], ['failed', 100], ['pending', 100]], 600],
  ]
  it.each(CASES)('%s', async (_n, paid, issued, siblings, expected) => {
    refreshReturns(paid, issued)
    manager.ops.mint.listByQuote.mockResolvedValue(siblings.map(([state, s], i) => makeOp({ id: `s${i}`, state, sats: s })))
    const claims = await claimOnchainQuote(MINT, 'q1')
    if (expected === null) {
      expect(claims).toStrictEqual([])
      expect(manager.ops.mint.prepare).not.toHaveBeenCalled()
      expect(manager.ops.mint.execute).not.toHaveBeenCalled()
      return
    }
    expect(manager.ops.mint.prepare).toHaveBeenCalledOnce()
    const input = manager.ops.mint.prepare.mock.calls[0][0]
    expect(input.quote).toStrictEqual({ mintUrl: MINT, quoteId: 'q1', method: 'onchain' })
    expect(sats(input.amount)).toBe(expected)
  })
  it('refreshes, reads the sibling ops, then prepares and executes; returns the finalized op as a claim', async () => {
    refreshReturns(700)
    const claims = await claimOnchainQuote(NOT_NORMALIZED, 'q1')
    expect(manager.quotes.mint.refresh).toHaveBeenCalledWith({ mintUrl: MINT, quoteId: 'q1' })
    expect(manager.ops.mint.listByQuote).toHaveBeenCalledWith({ mintUrl: MINT, quoteId: 'q1' })
    expect(manager.ops.mint.execute).toHaveBeenCalledExactlyOnceWith(preparedOp)
    expect(claims).toStrictEqual([claimRecord()])
    const order = [manager.quotes.mint.refresh, manager.ops.mint.prepare, manager.ops.mint.execute].map((f) => f.mock.invocationCallOrder[0])
    expect(order).toStrictEqual([...order].sort((a, b) => a - b))
  })
  describe('errors propagate unchanged (no join of an "already tracked" op)', () => {
    it.each([
      ['prepare failure', 'prepare', new Error('mint exploded')],
      ['already-tracked prepare failure', 'prepare', new Error('Mint quote q1 is already tracked by operation op-9')],
      ['execute failure', 'execute', new Error('issue failed')],
    ] as const)('%s', async (_n, step, error) => {
      refreshReturns(700)
      manager.ops.mint[step].mockRejectedValue(error)
      await expect(claimOnchainQuote(MINT, 'q1')).rejects.toBe(error)
      expect(manager.ops.mint.prepare).toHaveBeenCalledOnce()
      expect(manager.ops.mint.execute).toHaveBeenCalledTimes(step === 'execute' ? 1 : 0)
    })
    it('rejects when the executed op is not finalized (a pending op is not a claim)', async () => {
      refreshReturns(700)
      manager.ops.mint.execute.mockResolvedValue(makeOp({ state: 'pending' }))
      await expect(claimOnchainQuote(MINT, 'q1')).rejects.toThrow(/not finalized/)
    })
  })
})

describe('listOnchainClaims', () => {
  it('returns one record per finalized op, across the quotes of the mint', async () => {
    listPendingReturns(makeQuote({ quoteId: 'q1' }), makeQuote({ quoteId: 'q2', request: 'bcrt1qother' }), makeQuote({ quoteId: 'foreign', mintUrl: OTHER_MINT }))
    manager.ops.mint.listByQuote.mockImplementation(async ({ quoteId }: { quoteId: string }) =>
      quoteId === 'q1'
        ? [makeOp({ id: 'op1' }), makeOp({ id: 'op2', sats: 50, updatedAt: 9_500 })]
        : [makeOp({ id: 'op3', quoteId: 'q2', request: 'bcrt1qother', sats: 10, updatedAt: 9_900 })],
    )
    expect(await listOnchainClaims(NOT_NORMALIZED)).toStrictEqual([
      claimRecord(),
      claimRecord({ operationId: 'op2', amount: 50, completedAt: 9_500 }),
      claimRecord({ operationId: 'op3', quoteId: 'q2', request: 'bcrt1qother', amount: 10, completedAt: 9_900 }),
    ])
    expect(manager.ops.mint.listByQuote.mock.calls.map(([i]) => i)).toStrictEqual([{ mintUrl: MINT, quoteId: 'q1' }, { mintUrl: MINT, quoteId: 'q2' }])
  })
  it.each(['init', 'pending', 'executing', 'failed'])('ignores %s ops', async (state) => {
    listPendingReturns(makeQuote())
    manager.ops.mint.listByQuote.mockResolvedValue([makeOp({ id: 'unfinished', state }), makeOp({ id: 'done' })])
    expect((await listOnchainClaims(MINT)).map((c) => c.operationId)).toStrictEqual(['done'])
  })
  it('is empty when there are no onchain quotes', async () => {
    expect(await listOnchainClaims(MINT)).toStrictEqual([])
    expect(manager.ops.mint.listByQuote).not.toHaveBeenCalled()
  })
})

describe('onOnchainClaimed', () => {
  async function subscribe() {
    const handler = vi.fn()
    const sdkUnsubscribe = vi.fn()
    manager.on.mockReturnValue(sdkUnsubscribe)
    const unsubscribe = onOnchainClaimed(handler)
    await vi.waitFor(() => expect(manager.on).toHaveBeenCalled())
    const [event, listener] = manager.on.mock.calls[0]
    return { handler, unsubscribe, sdkUnsubscribe, event, emit: (operation: unknown) => listener({ mintUrl: MINT, operationId: 'op1', operation }) }
  }
  it('delivers a finalized onchain op as a claim record, from the finalized event', async () => {
    const { handler, emit, event } = await subscribe()
    emit(makeOp({ id: 'op7', quoteId: 'q9', sats: 321, updatedAt: 12_345 }))
    expect(event).toBe('mint-op:finalized')
    expect(handler).toHaveBeenCalledExactlyOnceWith(claimRecord({ operationId: 'op7', quoteId: 'q9', amount: 321, completedAt: 12_345 }))
  })
  it.each([
    ['a bolt11 op', { method: 'bolt11' }],
    ['a bolt12 op', { method: 'bolt12' }],
    ['an onchain op that is not finalized', { state: 'pending' }],
    ['a failed onchain op', { state: 'failed' }],
  ])('ignores %s', async (_n, overrides) => {
    const { handler, emit } = await subscribe()
    emit(makeOp(overrides))
    expect(handler).not.toHaveBeenCalled()
  })
  it('unsubscribes from the manager', async () => {
    const { unsubscribe, sdkUnsubscribe } = await subscribe()
    unsubscribe()
    expect(sdkUnsubscribe).toHaveBeenCalledOnce()
  })
  it('a manager lookup failure is warned (no address in the log) instead of swallowed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const boom = new Error('db closed')
    mocks.getCocoManager.mockRejectedValue(boom)
    onOnchainClaimed(vi.fn())
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    expect(warn.mock.calls[0][0]).toMatch(/^\[Onchain\]/)
    expect(warn.mock.calls[0]).toContain(boom)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('bcrt1')
    warn.mockRestore()
  })
  it('never subscribes when unsubscribed before the manager resolved', async () => {
    let resolveManager!: (m: typeof manager) => void
    mocks.getCocoManager.mockReturnValue(new Promise((resolve) => { resolveManager = resolve }))
    onOnchainClaimed(vi.fn())()
    resolveManager(manager)
    await new Promise((r) => setTimeout(r, 0))
    expect(manager.on).not.toHaveBeenCalled()
  })
})
