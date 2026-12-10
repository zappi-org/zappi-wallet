import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CashuOnchainSendOperator } from '@/modules/cashu/adapters/cashu-onchain-send.operator'
import { OnchainSendInvalidRequestError } from '@/core/errors'
import { sat } from '@/core/domain/amount'
import { createPendingTransfer, transitionPhase, type PendingTransfer, type TransferPhase } from '@/core/domain/pending-transfer'
import type { TransferIntent } from '@/core/ports/driven/transfer-operator.port'

const lock = vi.hoisted(() => ({ withMintCycleLock: vi.fn(), held: false }))
vi.mock('@/modules/cashu/internal/mint-cycle-lock', () => ({ withMintCycleLock: lock.withMintCycleLock }))

const ACCOUNT = 'https://mint.example'
const ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const TXID = '64c5b56cec8de37451449955c80805c23e6474bbcbb39fad957f6376e75e13fc'
const OUTPOINT = `${TXID}:0`
const NOW = 1_800_000_000_000

const makeIntent = (o: Partial<TransferIntent> = {}): TransferIntent => ({
  txId: 'tx-1', accountId: ACCOUNT, amount: sat(30_000), recipient: ADDRESS, memo: 'rent', displayDestination: ADDRESS,
  options: { quoteId: 'q1', feeId: 0 }, ...o,
})

function setup() {
  const backend = {
    prepareOnchainMelt: vi.fn(async () => {
      expect(lock.held).toBe(true) // prepare runs inside the per-mint lock
      return { operationId: 'op1', feeReserveSats: 14_534, amountSats: 30_000 }
    }),
    executeOnchainMelt: vi.fn(async (_id: string): Promise<Record<string, unknown>> => ({ state: 'pending' })),
    getOnchainMeltState: vi.fn(async (_id: string, _opts: { refresh: boolean }): Promise<Record<string, unknown>> => ({ state: 'pending' })),
  }
  return { backend, operator: new CashuOnchainSendOperator(backend as never) }
}

/** An outgoing transfer as the lifecycle holds it after prepare. */
const makeTransfer = (phase: TransferPhase = 'awaiting_confirmation', overrides: Partial<PendingTransfer> = {}): PendingTransfer => {
  const created = createPendingTransfer({
    id: 'transfer-1', txId: 'tx-1', direction: 'outgoing', finality: 'deferred', onExpiry: 'fail', now: NOW - 3 * 24 * 3600_000, amount: 30_000,
    transportRef: { type: 'onchain-melt', quoteId: 'q1', operationId: 'op1', address: ADDRESS, mintUrl: ACCOUNT, feeId: 0, feeReserve: 14_534 },
  })
  return { ...(phase === 'preparing' ? created : transitionPhase(created, phase, NOW)), ...overrides }
}

beforeEach(() => {
  vi.clearAllMocks()
  lock.held = false
  lock.withMintCycleLock.mockImplementation(async (_mint: string, fn: () => Promise<unknown>) => {
    lock.held = true
    try { return await fn() } finally { lock.held = false }
  })
})

describe('CashuOnchainSendOperator.prepare', () => {
  it('uses the onchain protocol', () => {
    expect(setup().operator.protocol).toBe('onchain')
  })

  it('prepares the melt for the quote and fee of the intent, inside the account lock, and describes the transfer', async () => {
    const { operator, backend } = setup()
    const transfer = await operator.prepare(makeIntent())

    expect(lock.withMintCycleLock).toHaveBeenCalledExactlyOnceWith(ACCOUNT, expect.any(Function))
    expect(backend.prepareOnchainMelt).toHaveBeenCalledExactlyOnceWith(ACCOUNT, 'q1', 0)
    expect(transfer).toMatchObject({ txId: 'tx-1', direction: 'outgoing', phase: 'preparing', finality: 'deferred', onExpiry: 'fail', amount: 30_000 })
    expect(transfer.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(transfer.transportRef).toEqual({
      type: 'onchain-melt', quoteId: 'q1', operationId: 'op1', address: ADDRESS, mintUrl: ACCOUNT, feeId: 0, feeReserve: 14_534,
      destination: ADDRESS, memo: 'rent',
    })
  })

  it('accepts fee id 0 and a larger fee id', async () => {
    const { operator, backend } = setup()
    await operator.prepare(makeIntent({ options: { quoteId: 'q1', feeId: 0 } }))
    await operator.prepare(makeIntent({ options: { quoteId: 'q2', feeId: 4 } }))
    expect(backend.prepareOnchainMelt.mock.calls.map((c) => c.slice(1))).toEqual([['q1', 0], ['q2', 4]])
  })

  it.each<[string, TransferIntent['options']]>([
    ['no options', undefined],
    ['empty options', {}],
    ['missing quoteId', { feeId: 0 }],
    ['non-string quoteId', { quoteId: 5, feeId: 0 }],
    ['missing feeId', { quoteId: 'q1' }],
    ['string feeId', { quoteId: 'q1', feeId: '1' }],
    ['fractional feeId', { quoteId: 'q1', feeId: 1.5 }],
    ['NaN feeId', { quoteId: 'q1', feeId: NaN }],
    ['null feeId', { quoteId: 'q1', feeId: null }],
  ])('invalid options (%s) -> OnchainSendInvalidRequestError, nothing prepared', async (_name, options) => {
    const { operator, backend } = setup()
    await expect(operator.prepare(makeIntent({ options }))).rejects.toBeInstanceOf(OnchainSendInvalidRequestError)
    expect(backend.prepareOnchainMelt).not.toHaveBeenCalled()
  })

  it('a prepare failure propagates (the lifecycle keeps it in preparing)', async () => {
    const { operator, backend } = setup()
    const boom = new Error('Not enough proofs to send')
    backend.prepareOnchainMelt.mockRejectedValueOnce(boom)
    await expect(operator.prepare(makeIntent())).rejects.toBe(boom)
  })
})

describe('CashuOnchainSendOperator.execute', () => {
  // Probe: pending covers "queued", "in mempool" and "0-conf" alike, so there is no in_transit.
  it.each<[string, Record<string, unknown>, TransferPhase]>([
    ['pending', { state: 'pending' }, 'awaiting_confirmation'],
    ['executing', { state: 'executing' }, 'awaiting_confirmation'],
    ['finalized', { state: 'finalized', outpoint: OUTPOINT, effectiveFeeSats: 11_000 }, 'settled'],
    ['failed', { state: 'failed', error: 'melt failed' }, 'failed'],
    ['rolled_back', { state: 'rolled_back' }, 'failed'],
    ['rolling_back (non-terminal)', { state: 'rolling_back' }, 'awaiting_confirmation'],
    ['init after execute (non-terminal)', { state: 'init' }, 'awaiting_confirmation'],
    ['unknown future state', { state: 'something_new' }, 'awaiting_confirmation'],
  ])('backend state %s -> phase %s', async (_name, result, phase) => {
    const { operator, backend } = setup()
    backend.executeOnchainMelt.mockResolvedValue(result)
    const transfer = await operator.execute(makeTransfer('preparing'))
    expect(transfer.phase).toBe(phase)
    expect(backend.executeOnchainMelt).toHaveBeenCalledExactlyOnceWith('op1')
  })

  it('an immediately finalized melt carries txid, outpoint and effective fee in the transport ref', async () => {
    const { operator, backend } = setup()
    backend.executeOnchainMelt.mockResolvedValue({ state: 'finalized', outpoint: OUTPOINT, effectiveFeeSats: 11_000 })
    const transfer = await operator.execute(makeTransfer('preparing'))
    expect(transfer.transportRef).toMatchObject({ operationId: 'op1', quoteId: 'q1', outpoint: OUTPOINT, txid: TXID, effectiveFee: 11_000 })
  })

  it('a pending melt has no txid yet', async () => {
    const { operator } = setup()
    const transfer = await operator.execute(makeTransfer('preparing'))
    expect(transfer.transportRef).not.toHaveProperty('txid')
    expect(transfer.transportRef).not.toHaveProperty('outpoint')
  })

  it('an execute error propagates (the lifecycle marks the transfer failed)', async () => {
    const { operator, backend } = setup()
    const boom = new Error('mint unreachable')
    backend.executeOnchainMelt.mockRejectedValue(boom)
    await expect(operator.execute(makeTransfer('preparing'))).rejects.toBe(boom)
  })

  it('does not take the account lock (prepare only)', async () => {
    const { operator } = setup()
    await operator.execute(makeTransfer('preparing'))
    expect(lock.withMintCycleLock).not.toHaveBeenCalled()
  })
})

describe('CashuOnchainSendOperator poll / pollLocal / confirmStuck', () => {
  const methods = [
    ['poll', true],
    ['pollLocal', false],
    ['confirmStuck', true],
  ] as const

  describe.each(methods)('%s', (method, refresh) => {
    const call = (operator: CashuOnchainSendOperator, transfer: PendingTransfer) => operator[method]!(transfer)

    it.each<[string, Record<string, unknown>, TransferPhase]>([
      ['finalized', { state: 'finalized', outpoint: OUTPOINT }, 'settled'],
      ['failed', { state: 'failed' }, 'failed'],
      ['rolled_back', { state: 'rolled_back' }, 'failed'],
      ['pending keeps the phase', { state: 'pending' }, 'awaiting_confirmation'],
      ['executing keeps the phase', { state: 'executing' }, 'awaiting_confirmation'],
    ])('backend state %s -> %s', async (_name, state, expected) => {
      const { operator, backend } = setup()
      backend.getOnchainMeltState.mockResolvedValue(state)
      expect(await call(operator, makeTransfer('awaiting_confirmation'))).toBe(expected)
    })

    it(`reads the operation with refresh=${refresh}`, async () => {
      const { operator, backend } = setup()
      await call(operator, makeTransfer())
      expect(backend.getOnchainMeltState).toHaveBeenCalledExactlyOnceWith('op1', { refresh })
    })

    it('never fails a pending melt because time has passed (outage hazard: funds locked, outcome unknown)', async () => {
      const { operator } = setup()
      const old = makeTransfer('awaiting_confirmation', { createdAt: NOW - 30 * 24 * 3600_000, updatedAt: NOW - 30 * 24 * 3600_000, expiresAt: NOW - 1000 })
      expect(await call(operator, old)).toBe('awaiting_confirmation')
    })

    it('a read error is never turned into "failed"', async () => {
      const { operator, backend } = setup()
      backend.getOnchainMeltState.mockRejectedValue(new Error('mint offline'))
      const outcome = await call(operator, makeTransfer()).then((phase) => phase, () => 'threw')
      expect(outcome).not.toBe('failed')
    })
  })

  describe('unknown / non-terminal SDK states never strand a started transfer in preparing', () => {
    it.each(['rolling_back', 'init', 'something_new'])('%s: a preparing transfer moves to awaiting_confirmation (pollLocal and confirmStuck too)', async (state) => {
      for (const method of ['poll', 'pollLocal', 'confirmStuck'] as const) {
        const { operator, backend } = setup()
        backend.getOnchainMeltState.mockResolvedValue({ state })
        expect(await operator[method]!(makeTransfer('preparing'))).toBe('awaiting_confirmation')
      }
    })

    it.each<TransferPhase>(['submitted', 'in_transit', 'awaiting_confirmation'])('%s: an unknown state leaves the phase unchanged', async (phase) => {
      const { operator, backend } = setup()
      backend.getOnchainMeltState.mockResolvedValue({ state: 'something_new' })
      expect(await operator.poll(makeTransfer(phase))).toBe(phase)
    })
  })

  describe('settledRef', () => {
    const settledRef = (operator: CashuOnchainSendOperator, transfer = makeTransfer()) => operator.settledRef!(transfer)

    it('adds outpoint, txid (before the colon) and effectiveFee from a refresh=false read, keeping the rest of the ref', async () => {
      const { operator, backend } = setup()
      backend.getOnchainMeltState.mockResolvedValue({ state: 'finalized', outpoint: OUTPOINT, effectiveFeeSats: 11_000 })
      const transfer = makeTransfer()
      expect(await settledRef(operator, transfer)).toEqual({ ...(transfer.transportRef as object), outpoint: OUTPOINT, txid: TXID, effectiveFee: 11_000 })
      expect(backend.getOnchainMeltState).toHaveBeenCalledExactlyOnceWith('op1', { refresh: false })
    })

    it.each<[string, Record<string, unknown>, string[]]>([
      ['no outpoint', { state: 'finalized', effectiveFeeSats: 5 }, ['effectiveFee']],
      ['no fee', { state: 'finalized', outpoint: OUTPOINT }, ['outpoint', 'txid']],
      ['neither', { state: 'finalized' }, []],
    ])('fields only when present (%s)', async (_name, state, keys) => {
      const { operator, backend } = setup()
      backend.getOnchainMeltState.mockResolvedValue(state)
      const ref = (await settledRef(operator)) as Record<string, unknown>
      for (const key of ['outpoint', 'txid', 'effectiveFee']) expect(key in ref).toBe(keys.includes(key))
    })

    it('not finalized on the local read: ONE remote read (refresh true) is used instead', async () => {
      const { operator, backend } = setup()
      backend.getOnchainMeltState
        .mockResolvedValueOnce({ state: 'pending' })
        .mockResolvedValueOnce({ state: 'finalized', outpoint: OUTPOINT, effectiveFeeSats: 11_000 })
      const ref = (await settledRef(operator)) as Record<string, unknown>
      expect(backend.getOnchainMeltState.mock.calls.map((c) => c[1])).toEqual([{ refresh: false }, { refresh: true }])
      expect(ref).toMatchObject({ outpoint: OUTPOINT, txid: TXID, effectiveFee: 11_000 })
    })

    it('finalized on the local read: no remote read', async () => {
      const { operator, backend } = setup()
      backend.getOnchainMeltState.mockResolvedValue({ state: 'finalized', outpoint: OUTPOINT })
      await settledRef(operator)
      expect(backend.getOnchainMeltState).toHaveBeenCalledOnce()
    })

    it('not finalized locally and the remote read fails: unchanged ref (no further retries)', async () => {
      const { operator, backend } = setup()
      backend.getOnchainMeltState.mockResolvedValueOnce({ state: 'pending' }).mockRejectedValueOnce(new Error('offline'))
      const transfer = makeTransfer()
      expect(await settledRef(operator, transfer)).toEqual(transfer.transportRef)
      expect(backend.getOnchainMeltState).toHaveBeenCalledTimes(2)
    })

    it('a read error returns the unchanged ref', async () => {
      const { operator, backend } = setup()
      backend.getOnchainMeltState.mockRejectedValue(new Error('offline'))
      const transfer = makeTransfer()
      expect(await settledRef(operator, transfer)).toEqual(transfer.transportRef)
    })
  })

  describe('recoverPreparing (local state only, never refreshes)', () => {
    it.each<[string, Record<string, unknown>, TransferPhase | null]>([
      ['pending', { state: 'pending' }, 'awaiting_confirmation'],
      ['executing', { state: 'executing' }, 'awaiting_confirmation'],
      ['rolling_back', { state: 'rolling_back' }, 'awaiting_confirmation'],
      ['finalized', { state: 'finalized', outpoint: OUTPOINT }, 'settled'],
      ['failed', { state: 'failed' }, 'failed'],
      ['rolled_back', { state: 'rolled_back' }, 'failed'],
      ['prepared (the startup sweep cancels it)', { state: 'prepared' }, null],
      ['init', { state: 'init' }, null],
    ])('op %s -> %s', async (_name, state, expected) => {
      const { operator, backend } = setup()
      backend.getOnchainMeltState.mockResolvedValue(state)
      expect(await operator.recoverPreparing!(makeTransfer('preparing'))).toBe(expected)
      expect(backend.getOnchainMeltState).toHaveBeenCalledExactlyOnceWith('op1', { refresh: false })
    })

    it.each([['a read error', () => Promise.reject(new Error('db closed'))], ['an operation that is not found', () => Promise.reject(new Error('onchain melt operation not found'))]])('%s -> null', async (_name, reject) => {
      const { operator, backend } = setup()
      backend.getOnchainMeltState.mockImplementation(reject)
      expect(await operator.recoverPreparing!(makeTransfer('preparing'))).toBeNull()
    })
  })

  it('has no reclaim: a pending melt cannot be taken back once the mint holds it', () => {
    expect(setup().operator.reclaim).toBeUndefined()
  })
})
