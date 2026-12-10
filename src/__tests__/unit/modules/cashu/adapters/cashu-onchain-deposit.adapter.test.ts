import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sha256 } from '@noble/hashes/sha2.js'
import {
  CashuOnchainDepositAdapter,
  type OnchainDepositBackend,
} from '@/modules/cashu/adapters/cashu-onchain-deposit.adapter'
import type { OnchainClaimRecord, OnchainQuoteRecord } from '@/modules/cashu/internal/cashu-onchain-deposit'
import { OnchainDepositAddressInvalidError } from '@/core/errors'
import { sat } from '@/core/domain/amount'

type Network = 'mainnet' | 'regtest'

// Vectors copied from the O1a bitcoin-address tests
const P2WPKH = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const REGTEST = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'
const P2PKH = '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH'
const REGTEST_P2PKH = 'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r'
const TESTNET = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'
const WITNESS_V2 = 'bc1z0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq2tdauy'

// The caller's account key differs from the SDK-normalised mint url in the records;
// the service compares accountId strictly, so the caller's notation must be echoed.
const ACCOUNT = 'https://Mint.Example/'
const NORMALIZED = 'https://mint.example'
const BOTH: readonly Network[] = ['mainnet', 'regtest']

const makeQuote = (o: Partial<OnchainQuoteRecord> = {}): OnchainQuoteRecord => ({
  quoteId: 'q1', mintUrl: NORMALIZED, request: P2WPKH, createdAt: 1_000, expiry: null, amountPaid: 0, amountIssued: 0, ...o,
})
const makeClaim = (o: Partial<OnchainClaimRecord> = {}): OnchainClaimRecord => ({
  operationId: 'op1', quoteId: 'q1', mintUrl: NORMALIZED, request: P2WPKH, amount: 700, completedAt: 9_000, ...o,
})
const depositClaim = (o: Record<string, unknown> = {}) => ({
  depositId: 'op1', addressId: 'q1', accountId: ACCOUNT, address: P2WPKH, amount: sat(700), completedAt: 9_000, ...o,
})

function setup(quotes: OnchainQuoteRecord[] = [makeQuote()], allowedNetworks: readonly Network[] = BOTH, resolveAccountId?: (mintUrl: string) => string) {
  const handlers: ((claim: OnchainClaimRecord) => void)[] = []
  const unsubscribe = vi.fn()
  const backend = {
    isOnchainReceiveSupported: vi.fn(async () => true),
    createOnchainQuote: vi.fn(async () => makeQuote({ quoteId: 'fresh' })),
    listOnchainQuotes: vi.fn(async () => quotes),
    claimOnchainQuote: vi.fn(async () => [makeClaim()]),
    listOnchainClaims: vi.fn(async () => [] as OnchainClaimRecord[]),
    onOnchainClaimed: vi.fn((handler: (claim: OnchainClaimRecord) => void) => {
      handlers.push(handler)
      return unsubscribe
    }),
  } satisfies OnchainDepositBackend
  const adapter = new CashuOnchainDepositAdapter(backend, { sha256, allowedNetworks, resolveAccountId })
  return { backend, adapter, handlers, unsubscribe }
}

describe('CashuOnchainDepositAdapter', () => {
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => warn.mockRestore())
  describe('listAddresses', () => {
    it('maps quotes (bigint amounts, caller accountId, expiry kept) in backend order', async () => {
      const { adapter, backend } = setup([
        makeQuote({ quoteId: 'a', expiry: 8_000, amountPaid: 700, amountIssued: 200 }),
        makeQuote({ quoteId: 'b', request: P2PKH }),
      ])
      expect(await adapter.listAddresses(ACCOUNT)).toStrictEqual([
        { id: 'a', accountId: ACCOUNT, address: P2WPKH, createdAt: 1_000, expiresAt: 8_000, receivedSats: 700n, claimedSats: 200n },
        { id: 'b', accountId: ACCOUNT, address: P2PKH, createdAt: 1_000, expiresAt: null, receivedSats: 0n, claimedSats: 0n },
      ])
      expect(backend.listOnchainQuotes).toHaveBeenCalledWith(ACCOUNT, expect.anything())
    })
    it.each([
      ['refresh: true', { refresh: true }, true],
      ['refresh: false', { refresh: false }, false],
      ['no options', undefined, false],
    ])('forwards %s', async (_n, opts, expected) => {
      const { adapter, backend } = setup()
      await adapter.listAddresses(ACCOUNT, opts)
      expect(backend.listOnchainQuotes).toHaveBeenCalledExactlyOnceWith(ACCOUNT, { refresh: expected })
    })
    // every canonical address with the request spellings a mint may hand out
    const SPELLINGS: [string, (a: string) => string][] = [
      ['bare', (a) => a],
      ['padded with whitespace', (a) => `  ${a}\n`],
      ['bitcoin: URI with params', (a) => `bitcoin:${a}?amount=1&label=x`],
      ['BITCOIN: URI', (a) => `BITCOIN:${a}`],
    ]
    const CANONICAL = [P2WPKH, REGTEST, P2PKH, REGTEST_P2PKH].flatMap((address) => {
      const bech32 = /^bcrt?1/.test(address)
      return [
        ...SPELLINGS.map(([name, f]) => [`${address.slice(0, 6)}… ${name}`, f(address), address] as const),
        ...(bech32 ? [[`${address.slice(0, 6)}… UPPERCASE`, address.toUpperCase(), address] as const] : []),
      ]
    })
    it.each(CANONICAL)('canonicalises %s', async (_n, request, expected) => {
      const { adapter } = setup([makeQuote({ request })])
      expect((await adapter.listAddresses(ACCOUNT))[0].address).toBe(expected)
    })
    describe('skips unusable quotes, keeps the others, warns once per quote', () => {
      const SKIPPED: [string, Partial<OnchainQuoteRecord>, readonly Network[]][] = [
        ['garbage', { request: 'not-an-address' }, BOTH],
        ['empty request', { request: '' }, BOTH],
        ['testnet tb1', { request: TESTNET }, BOTH],
        ['mainnet when only regtest is allowed', { request: P2WPKH }, ['regtest']],
        ['regtest when only mainnet is allowed', { request: REGTEST }, ['mainnet']],
        ['unsupported witness version', { request: WITNESS_V2 }, BOTH],
        ['bitcoin: URI with a garbage address', { request: 'bitcoin:nope?amount=1' }, BOTH],
        ['non-integer amountPaid', { amountPaid: 1.5 }, BOTH],
        ['amountIssued beyond the safe integer range', { amountIssued: 2 ** 53 }, BOTH],
        ['NaN amount', { amountPaid: NaN }, BOTH],
      ]
      it.each(SKIPPED)('%s', async (_n, bad, allowed) => {
        const good = allowed.includes('mainnet') ? P2WPKH : REGTEST
        const { adapter } = setup([makeQuote({ quoteId: 'bad', ...bad }), makeQuote({ quoteId: 'good', request: good })], allowed)
        expect((await adapter.listAddresses(ACCOUNT)).map((a) => a.id)).toStrictEqual(['good'])
        expect(warn).toHaveBeenCalledTimes(1)
        await adapter.listAddresses(ACCOUNT)
        expect(warn).toHaveBeenCalledTimes(1)
      })
    })
  })
  describe('createAddress', () => {
    it('reads the existing quotes (no refresh), creates, and returns the mapped address', async () => {
      const { adapter, backend } = setup([makeQuote({ quoteId: 'old' })])
      backend.createOnchainQuote.mockResolvedValue(makeQuote({ quoteId: 'fresh', request: `bitcoin:${REGTEST.toUpperCase()}?label=x` }))
      expect(await adapter.createAddress(ACCOUNT)).toStrictEqual({
        id: 'fresh', accountId: ACCOUNT, address: REGTEST, createdAt: 1_000, expiresAt: null, receivedSats: 0n, claimedSats: 0n,
      })
      expect(backend.listOnchainQuotes).toHaveBeenCalledExactlyOnceWith(ACCOUNT, { refresh: false })
      expect(backend.createOnchainQuote).toHaveBeenCalledExactlyOnceWith(ACCOUNT)
    })
    const INVALID: [string, string][] = [['garbage', 'not-an-address'], ['testnet tb1', TESTNET], ['unsupported witness', WITNESS_V2]]
    const expectInvalid = async (promise: Promise<unknown>, request: string) => {
      const error = await promise.catch((e: unknown) => e)
      expect(error).toBeInstanceOf(OnchainDepositAddressInvalidError)
      expect((error as OnchainDepositAddressInvalidError).code).toBe('ONCHAIN_DEPOSIT_ADDRESS_INVALID')
      expect((error as Error).message).not.toContain(request)
    }
    it.each(INVALID)('throws for a newly created %s quote without leaking the address', async (_n, request) => {
      const { adapter, backend } = setup([])
      backend.createOnchainQuote.mockResolvedValue(makeQuote({ request }))
      await expectInvalid(adapter.createAddress(ACCOUNT), request)
    })
    it.each(INVALID)('never creates another quote while a rejected %s quote exists', async (_n, request) => {
      const { adapter, backend } = setup([makeQuote({ quoteId: 'ok' }), makeQuote({ quoteId: 'dead', request })])
      await expectInvalid(adapter.createAddress(ACCOUNT), request)
      expect(backend.createOnchainQuote).not.toHaveBeenCalled()
    })
    it('rejects a mainnet address (new or existing) when only regtest is allowed', async () => {
      const created = setup([], ['regtest'])
      await expect(created.adapter.createAddress(ACCOUNT)).rejects.toBeInstanceOf(OnchainDepositAddressInvalidError)
      const existing = setup([makeQuote()], ['regtest'])
      await expect(existing.adapter.createAddress(ACCOUNT)).rejects.toBeInstanceOf(OnchainDepositAddressInvalidError)
      expect(existing.backend.createOnchainQuote).not.toHaveBeenCalled()
    })
    it('propagates a backend failure unchanged', async () => {
      const { adapter, backend } = setup([])
      const failure = new Error('mint down')
      backend.createOnchainQuote.mockRejectedValue(failure)
      await expect(adapter.createAddress(ACCOUNT)).rejects.toBe(failure)
    })
  })
  it.each([true, false])('isSupported passes %s through', async (value) => {
    const { adapter, backend } = setup()
    backend.isOnchainReceiveSupported.mockResolvedValue(value)
    expect(await adapter.isSupported(ACCOUNT)).toBe(value)
    expect(backend.isOnchainReceiveSupported).toHaveBeenCalledExactlyOnceWith(ACCOUNT)
  })
  describe('claim', () => {
    it('claims a known address; records carry the caller accountId and addressId = quoteId', async () => {
      const { adapter, backend } = setup()
      backend.claimOnchainQuote.mockResolvedValue([makeClaim(), makeClaim({ operationId: 'op2', amount: 200 })])
      expect(await adapter.claim('q1', ACCOUNT)).toStrictEqual([
        depositClaim(),
        depositClaim({ depositId: 'op2', amount: sat(200) }),
      ])
      expect(backend.claimOnchainQuote).toHaveBeenCalledExactlyOnceWith(ACCOUNT, 'q1')
    })
    it.each([
      ['an unlisted address', [makeQuote({ quoteId: 'other' })]],
      ['an address that was skipped', [makeQuote({ request: 'garbage' })]],
    ])('returns [] without claiming %s', async (_n, quotes) => {
      const { adapter, backend } = setup(quotes)
      expect(await adapter.claim('q1', ACCOUNT)).toStrictEqual([])
      expect(backend.claimOnchainQuote).not.toHaveBeenCalled()
    })
    it('returns [] when nothing was claimable', async () => {
      const { adapter, backend } = setup()
      backend.claimOnchainQuote.mockResolvedValue([])
      expect(await adapter.claim('q1', ACCOUNT)).toStrictEqual([])
    })
  })
  describe('listClaims', () => {
    it('maps claims with the canonical address of their quote and the caller accountId', async () => {
      const request = `bitcoin:${P2WPKH.toUpperCase()}`
      const { adapter, backend } = setup([makeQuote({ request })])
      backend.listOnchainClaims.mockResolvedValue([makeClaim({ request }), makeClaim({ operationId: 'op2', amount: 50 })])
      expect(await adapter.listClaims(ACCOUNT)).toStrictEqual([depositClaim(), depositClaim({ depositId: 'op2', amount: sat(50) })])
      expect(backend.listOnchainClaims).toHaveBeenCalledExactlyOnceWith(ACCOUNT)
    })
    it.each([
      ['unknown', makeQuote({ quoteId: 'other' })],
      ['skipped (garbage address)', makeQuote({ request: 'garbage' })],
    ])('drops claims of a %s quote and keeps the rest', async (_n, listed) => {
      const { adapter, backend } = setup([listed, makeQuote({ quoteId: 'q2' })])
      backend.listOnchainClaims.mockResolvedValue([makeClaim({ operationId: 'orphan' }), makeClaim({ operationId: 'kept', quoteId: 'q2' })])
      expect((await adapter.listClaims(ACCOUNT)).map((c) => c.depositId)).toStrictEqual(['kept'])
    })
  })
  describe('onClaimed', () => {
    it('delivers mapped claims; with no caller, accountId is the claim mintUrl as is', async () => {
      const { adapter, handlers, backend } = setup()
      const handler = vi.fn()
      adapter.onClaimed(handler)
      handlers[0](makeClaim({ operationId: 'op9', amount: 123, completedAt: 42 }))
      await vi.waitFor(() => expect(handler).toHaveBeenCalledOnce())
      expect(handler).toHaveBeenCalledWith(depositClaim({ depositId: 'op9', accountId: NORMALIZED, amount: sat(123), completedAt: 42 }))
      expect(backend.listOnchainQuotes).toHaveBeenCalledWith(NORMALIZED, expect.anything())
    })
    it('reports the app accountId produced by resolveAccountId (given the claim mint url)', async () => {
      const resolve = vi.fn(() => ACCOUNT)
      const { adapter, handlers } = setup(undefined, BOTH, resolve)
      const handler = vi.fn()
      adapter.onClaimed(handler)
      handlers[0](makeClaim())
      await vi.waitFor(() => expect(handler).toHaveBeenCalledOnce())
      expect(resolve).toHaveBeenCalledWith(NORMALIZED)
      expect(handler).toHaveBeenCalledWith(depositClaim())
    })
    it('a failing lookup is warned with the [Onchain] prefix and no address, and later claims still arrive', async () => {
      const { adapter, handlers, backend } = setup()
      const handler = vi.fn()
      backend.listOnchainQuotes.mockRejectedValueOnce(new Error('db closed'))
      adapter.onClaimed(handler)
      handlers[0](makeClaim({ operationId: 'lost' }))
      await vi.waitFor(() => expect(warn).toHaveBeenCalled())
      expect(warn.mock.calls[0][0]).toMatch(/^\[Onchain\]/)
      expect(JSON.stringify(warn.mock.calls)).not.toContain(P2WPKH)
      handlers[0](makeClaim({ operationId: 'next' }))
      await vi.waitFor(() => expect(handler).toHaveBeenCalledOnce())
    })
    it('drops a claim of an unknown quote and still delivers later ones', async () => {
      const { adapter, handlers } = setup()
      const handler = vi.fn()
      adapter.onClaimed(handler)
      handlers[0](makeClaim({ operationId: 'orphan', quoteId: 'unknown' }))
      handlers[0](makeClaim({ operationId: 'kept' }))
      await vi.waitFor(() => expect(handler).toHaveBeenCalled())
      expect(handler.mock.calls.map(([c]) => c.depositId)).toStrictEqual(['kept'])
    })
    it('returns the backend unsubscribe', () => {
      const { adapter, unsubscribe } = setup()
      adapter.onClaimed(vi.fn())()
      expect(unsubscribe).toHaveBeenCalledOnce()
    })
  })
})
