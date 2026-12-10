import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OnchainSendService } from '@/core/services/onchain-send.service'
import {
  OnchainSendFailedError,
  OnchainSendInvalidRequestError,
  OnchainSendQuoteExpiredError,
  OnchainSendUnsupportedError,
} from '@/core/errors'
import { createPendingTransfer, transitionPhase, type PendingTransfer, type TransferPhase } from '@/core/domain/pending-transfer'
import { sat } from '@/core/domain/amount'
import type { OnchainSendGateway, OnchainSendQuote } from '@/core/ports/driven/onchain-send-gateway.port'
import type { OnchainFeeOption } from '@/core/domain/onchain-fee'

const NOW = 1_000_000
const ACCOUNT = 'acct-1'
const ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const CAP = 2_100_000_000_000_000
const FEES: OnchainFeeOption[] = [
  { id: 10, fee: 30, targetBlocks: 1 },
  { id: 11, fee: 12, targetBlocks: 3 },
  { id: 12, fee: 4, targetBlocks: 6 },
]

const makeQuote = (o: Partial<OnchainSendQuote> = {}): OnchainSendQuote => ({
  id: 'q1', accountId: ACCOUNT, address: ADDRESS, amountSats: 50_000, feeOptions: FEES, expiresAt: null, ...o,
})
const transferIn = (phase: TransferPhase): PendingTransfer => {
  const created = createPendingTransfer({
    id: 'transfer-1', txId: 'tx-fixed', direction: 'outgoing', finality: 'deferred', onExpiry: 'fail', transportRef: { protocol: 'onchain' }, now: NOW,
  })
  return phase === 'preparing' ? created : transitionPhase(created, phase, NOW)
}

function setup(opts: { supported?: boolean; quote?: OnchainSendQuote; phase?: TransferPhase } = {}) {
  const gateway = {
    isSupported: vi.fn(async () => opts.supported ?? true),
    quote: vi.fn(async () => opts.quote ?? makeQuote()),
  } satisfies OnchainSendGateway
  const transfers = { initiateTransfer: vi.fn(async (_intent: unknown, _protocol: string) => transferIn(opts.phase ?? 'submitted')) }
  const service = new OnchainSendService({ gateway, transfers, newTxId: () => 'tx-fixed', clock: () => NOW })
  return { service, gateway, transfers }
}
const request = (o: object = {}) => ({ accountId: ACCOUNT, address: ADDRESS, amountSats: 50_000, ...o })

describe('OnchainSendService.quote', () => {
  it('returns the gateway quote unchanged and asks the gateway with the plain request', async () => {
    const quote = makeQuote()
    const { service, gateway } = setup({ quote })
    const result = await service.quote(request())
    expect(result.quote).toBe(quote)
    expect(gateway.quote).toHaveBeenCalledExactlyOnceWith({ accountId: ACCOUNT, address: ADDRESS, amountSats: 50_000 })
  })

  it.each<[string, object]>([
    ['zero amount', { amountSats: 0 }],
    ['negative amount', { amountSats: -1 }],
    ['fractional amount', { amountSats: 1.5 }],
    ['NaN amount', { amountSats: NaN }],
    ['infinite amount', { amountSats: Infinity }],
    ['amount above the 21M BTC cap', { amountSats: CAP + 1 }],
    ['empty address', { address: '' }],
  ])('%s is rejected before any gateway call', async (_name, overrides) => {
    const { service, gateway } = setup()
    await expect(service.quote(request(overrides))).rejects.toBeInstanceOf(OnchainSendInvalidRequestError)
    expect(gateway.isSupported).not.toHaveBeenCalled()
    expect(gateway.quote).not.toHaveBeenCalled()
  })

  it('accepts the 1 sat minimum and the cap', async () => {
    const { service } = setup()
    await expect(service.quote(request({ amountSats: 1 }))).resolves.toBeDefined()
    await expect(service.quote(request({ amountSats: CAP }))).resolves.toBeDefined()
  })

  it('an unsupported account rejects after exactly one support check and never quotes', async () => {
    const { service, gateway } = setup({ supported: false })
    await expect(service.quote(request())).rejects.toBeInstanceOf(OnchainSendUnsupportedError)
    expect(gateway.isSupported).toHaveBeenCalledExactlyOnceWith(ACCOUNT)
    expect(gateway.quote).not.toHaveBeenCalled()
  })

  it('checks support exactly once on the happy path', async () => {
    const { service, gateway } = setup()
    await service.quote(request())
    expect(gateway.isSupported).toHaveBeenCalledOnce()
  })

  it('a gateway quote without fee options is an invalid request ("no fee options")', async () => {
    const { service } = setup({ quote: makeQuote({ feeOptions: [] }) })
    await expect(service.quote(request())).rejects.toThrow(/no fee options/)
    await expect(service.quote(request())).rejects.toBeInstanceOf(OnchainSendInvalidRequestError)
  })

  it.each<[string, number | undefined, number]>([
    ['default target is 3 blocks', undefined, 11],
    ['target 1 block', 1, 10],
    ['target 6 blocks', 6, 12],
    ['target 2 blocks picks the closest option at or below', 2, 10],
    ['target 100 blocks picks the slowest option at or below', 100, 12],
  ])('recommended fee: %s', async (_name, targetBlocks, expectedId) => {
    const { service } = setup()
    const result = await service.quote(request(targetBlocks === undefined ? {} : { targetBlocks }))
    expect(result.recommendedFeeId).toBe(expectedId)
  })

  it('when every option is slower than the target, the fastest one is recommended', async () => {
    const { service } = setup({ quote: makeQuote({ feeOptions: [{ id: 5, fee: 1, targetBlocks: 12 }, { id: 6, fee: 2, targetBlocks: 8 }] }) })
    expect((await service.quote(request())).recommendedFeeId).toBe(6)
  })

  it('options with no usable (non-finite) target are an invalid request ("no usable fee option")', async () => {
    const { service } = setup({ quote: makeQuote({ feeOptions: [{ id: 5, fee: 1, targetBlocks: NaN }, { id: 6, fee: 2, targetBlocks: Infinity }] }) })
    const error = await service.quote(request()).catch((e) => e)
    expect(error).toBeInstanceOf(OnchainSendInvalidRequestError)
    expect(error.message).toContain('no usable fee option')
  })

  it('a gateway failure propagates unchanged', async () => {
    const { service, gateway } = setup()
    const boom = new Error('backend down')
    gateway.quote.mockRejectedValueOnce(boom)
    await expect(service.quote(request())).rejects.toBe(boom)
  })
})

describe('OnchainSendService.send', () => {
  let t: ReturnType<typeof setup>
  beforeEach(() => { t = setup() })

  it('starts the onchain transfer with the full intent and returns both ids', async () => {
    const quote = makeQuote()
    await expect(t.service.send({ quote, feeId: 11, memo: 'rent' })).resolves.toStrictEqual({ transferId: 'transfer-1', txId: 'tx-fixed' })
    expect(t.transfers.initiateTransfer).toHaveBeenCalledExactlyOnceWith(
      {
        txId: 'tx-fixed', accountId: ACCOUNT, amount: sat(50_000), recipient: ADDRESS, memo: 'rent', displayDestination: ADDRESS,
        options: { quoteId: 'q1', feeId: 11 },
      },
      'onchain',
    )
  })

  it('works without a memo', async () => {
    await t.service.send({ quote: makeQuote(), feeId: 10 })
    expect(t.transfers.initiateTransfer.mock.calls[0][0]).toMatchObject({ memo: undefined, options: { quoteId: 'q1', feeId: 10 } })
  })

  it('generates a uuid tx id by default', async () => {
    const service = new OnchainSendService({ gateway: t.gateway, transfers: t.transfers })
    const { txId } = await service.send({ quote: makeQuote(), feeId: 10 })
    expect(txId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  })

  it.each([['not offered', 99], ['negative', -1], ['fractional', 11.5], ['NaN', NaN]])('feeId %s is rejected and nothing starts', async (_name, feeId) => {
    await expect(t.service.send({ quote: makeQuote(), feeId })).rejects.toBeInstanceOf(OnchainSendInvalidRequestError)
    expect(t.transfers.initiateTransfer).not.toHaveBeenCalled()
  })

  it.each<[string, number | null, boolean]>([
    ['no expiry', null, true],
    ['expires 1 ms from now', NOW + 1, true],
    ['expires exactly now', NOW, false],
    ['expired earlier', NOW - 1, false],
  ])('quote with %s: sendable=%s', async (_name, expiresAt, sendable) => {
    const promise = t.service.send({ quote: makeQuote({ expiresAt }), feeId: 10 })
    if (sendable) await expect(promise).resolves.toBeDefined()
    else {
      await expect(promise).rejects.toBeInstanceOf(OnchainSendQuoteExpiredError)
      expect(t.transfers.initiateTransfer).not.toHaveBeenCalled()
    }
  })

  it.each<TransferPhase>(['preparing', 'submitted', 'in_transit', 'awaiting_confirmation', 'settled'])('a transfer in phase %s is a successful start', async (phase) => {
    t = setup({ phase })
    await expect(t.service.send({ quote: makeQuote(), feeId: 10 })).resolves.toMatchObject({ transferId: 'transfer-1' })
  })

  it('a failed transfer throws OnchainSendFailedError carrying the transfer id', async () => {
    t = setup({ phase: 'failed' })
    const error = await t.service.send({ quote: makeQuote(), feeId: 10 }).catch((e) => e)
    expect(error).toBeInstanceOf(OnchainSendFailedError)
    expect(error.code).toBe('ONCHAIN_SEND_FAILED')
    expect(error.transferId).toBe('transfer-1')
  })

  describe('double-send guard (per quote id)', () => {
    it('a second send of the same quote while the first is pending is rejected', async () => {
      let release!: (transfer: PendingTransfer) => void
      t.transfers.initiateTransfer.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
      const first = t.service.send({ quote: makeQuote(), feeId: 10 })

      await expect(t.service.send({ quote: makeQuote(), feeId: 11 })).rejects.toBeInstanceOf(OnchainSendQuoteExpiredError)
      release(transferIn('submitted'))
      await first
      expect(t.transfers.initiateTransfer).toHaveBeenCalledOnce()
    })

    it('a successfully started quote stays blocked for the session: "already used"', async () => {
      await t.service.send({ quote: makeQuote(), feeId: 10 })
      const error = await t.service.send({ quote: makeQuote(), feeId: 10 }).catch((e) => e)
      expect(error).toBeInstanceOf(OnchainSendQuoteExpiredError)
      expect(error.message).toBe('Onchain send quote already used; request a new quote')
      expect(t.transfers.initiateTransfer).toHaveBeenCalledOnce()
    })

    it('another quote is not blocked, even while the first is pending', async () => {
      t.transfers.initiateTransfer.mockImplementationOnce(() => new Promise(() => {}))
      void t.service.send({ quote: makeQuote({ id: 'a' }), feeId: 10 })
      await expect(t.service.send({ quote: makeQuote({ id: 'b' }), feeId: 10 })).resolves.toBeDefined()
    })

    // Quotes are single-use on the backend (one op per quote, ever): never released.
    it.each<[string, () => void]>([
      ['a thrown initiate', () => t.transfers.initiateTransfer.mockRejectedValueOnce(new Error('prepare failed'))],
      ['a failed phase', () => t.transfers.initiateTransfer.mockResolvedValueOnce(transferIn('failed'))],
    ])('is NOT released after %s: a retry is QuoteExpired (already used) and starts nothing', async (_name, arrange) => {
      arrange()
      await expect(t.service.send({ quote: makeQuote(), feeId: 10 })).rejects.toBeDefined()
      const error = await t.service.send({ quote: makeQuote(), feeId: 10 }).catch((e) => e)
      expect(error).toBeInstanceOf(OnchainSendQuoteExpiredError)
      expect(error.message).toContain('already used')
      expect(t.transfers.initiateTransfer).toHaveBeenCalledOnce()
    })

    it('check order: expiry, then feeId, then used', async () => {
      await t.service.send({ quote: makeQuote(), feeId: 10 })
      await expect(t.service.send({ quote: makeQuote(), feeId: 99 })).rejects.toBeInstanceOf(OnchainSendInvalidRequestError)
      const expired = await t.service.send({ quote: makeQuote({ expiresAt: NOW }), feeId: 10 }).catch((e) => e)
      expect(expired.message).not.toContain('already used')
    })
  })
})
