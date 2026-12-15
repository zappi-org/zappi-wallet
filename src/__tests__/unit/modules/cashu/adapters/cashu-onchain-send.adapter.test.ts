import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sha256 } from '@noble/hashes/sha2.js'
import {
  CashuOnchainSendGateway,
  type OnchainSendBackend,
} from '@/modules/cashu/adapters/cashu-onchain-send.adapter'
import type { OnchainMeltQuoteRecord } from '@/modules/cashu/internal/cashu-onchain-send'
import { OnchainSendInvalidRequestError, OnchainSendUnsupportedError } from '@/core/errors'

type Network = 'mainnet' | 'regtest'

// Vectors copied from the bitcoin-address tests
const P2WPKH = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const REGTEST = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'
const BAD_CHECKSUM = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5'
const TESTNET = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'

// The caller's account key differs from the SDK-normalised mint url in the records: the caller's notation is echoed.
const ACCOUNT = 'https://Mint.Example/'
const NORMALIZED = 'https://mint.example'
const MIN = 546
const MAX = 500_000
const AMOUNT = 30_000

const makeRecord = (o: Partial<OnchainMeltQuoteRecord> = {}): OnchainMeltQuoteRecord => ({
  quoteId: 'q1', mintUrl: NORMALIZED, address: P2WPKH, amountSats: AMOUNT,
  feeOptions: [{ feeIndex: 0, feeReserveSats: 14_534, estimatedBlocks: 1 }], expiresAtMs: 1_796_874_459_000, ...o,
})

function setup(opts: { support?: { supported: boolean; minSats: number | null; maxSats: number | null }; record?: OnchainMeltQuoteRecord; networks?: readonly Network[] } = {}) {
  const backend = {
    getOnchainSendSupport: vi.fn(async () => opts.support ?? { supported: true, minSats: MIN, maxSats: MAX }),
    createOnchainMeltQuote: vi.fn(async (_account: string, _address: string, amountSats: number) => opts.record ?? makeRecord({ amountSats })),
  } satisfies OnchainSendBackend
  const gateway = new CashuOnchainSendGateway(backend, { sha256, allowedNetworks: opts.networks ?? ['mainnet'] })
  return { backend, gateway }
}
const request = (o: Partial<{ accountId: string; address: string; amountSats: number }> = {}) => ({ accountId: ACCOUNT, address: P2WPKH, amountSats: AMOUNT, ...o })

describe('CashuOnchainSendGateway.isSupported', () => {
  it.each([true, false])('passes the backend answer (%s) for the account', async (supported) => {
    const { gateway, backend } = setup({ support: { supported, minSats: null, maxSats: null } })
    await expect(gateway.isSupported(ACCOUNT)).resolves.toBe(supported)
    expect(backend.getOnchainSendSupport).toHaveBeenCalledExactlyOnceWith(ACCOUNT)
  })
})

describe('CashuOnchainSendGateway.quote', () => {
  let t: ReturnType<typeof setup>
  beforeEach(() => { t = setup() })

  it('maps the backend record to the port quote and echoes the caller account', async () => {
    t = setup({ record: makeRecord({ feeOptions: [{ feeIndex: 2, feeReserveSats: 900, estimatedBlocks: 1 }, { feeIndex: 0, feeReserveSats: 300, estimatedBlocks: 6 }] }) })
    await expect(t.gateway.quote(request())).resolves.toStrictEqual({
      id: 'q1', accountId: ACCOUNT, address: P2WPKH, amountSats: AMOUNT,
      feeOptions: [{ id: 2, fee: 900, targetBlocks: 1 }, { id: 0, fee: 300, targetBlocks: 6 }],
      expiresAt: 1_796_874_459_000,
    })
    expect(t.backend.createOnchainMeltQuote).toHaveBeenCalledExactlyOnceWith(ACCOUNT, P2WPKH, AMOUNT)
  })

  it('a quote without expiry has expiresAt null', async () => {
    t = setup({ record: makeRecord({ expiresAtMs: null }) })
    expect((await t.gateway.quote(request())).expiresAt).toBeNull()
  })

  it('the canonical address is used for the quote (upper-case bech32 in, lower case out)', async () => {
    await t.gateway.quote(request({ address: P2WPKH.toUpperCase() }))
    expect(t.backend.createOnchainMeltQuote).toHaveBeenCalledWith(ACCOUNT, P2WPKH, AMOUNT)
  })

  it.each<[string, string, readonly Network[]]>([
    ['bad checksum', BAD_CHECKSUM, ['mainnet']],
    ['testnet address', TESTNET, ['mainnet', 'regtest']],
    ['regtest address on a mainnet-only build', REGTEST, ['mainnet']],
    ['mainnet address on a regtest-only build', P2WPKH, ['regtest']],
    ['empty string', '', ['mainnet']],
    ['garbage', 'hello world', ['mainnet']],
  ])('address validation: %s is rejected without any backend call', async (_name, address, networks) => {
    t = setup({ networks })
    await expect(t.gateway.quote(request({ address }))).rejects.toBeInstanceOf(OnchainSendInvalidRequestError)
    expect(t.backend.getOnchainSendSupport).not.toHaveBeenCalled()
    expect(t.backend.createOnchainMeltQuote).not.toHaveBeenCalled()
  })

  it('a regtest address is accepted when regtest is allowed', async () => {
    t = setup({ networks: ['mainnet', 'regtest'], record: makeRecord({ address: REGTEST }) })
    await expect(t.gateway.quote(request({ address: REGTEST }))).resolves.toMatchObject({ address: REGTEST })
  })

  it.each<[string, number, boolean]>([
    ['below the minimum', MIN - 1, false],
    ['exactly the minimum', MIN, true],
    ['exactly the maximum', MAX, true],
    ['above the maximum', MAX + 1, false],
  ])('amount %s (limits 546..500000 known)', async (_name, amountSats, accepted) => {
    const promise = t.gateway.quote(request({ amountSats }))
    if (accepted) await expect(promise).resolves.toMatchObject({ amountSats })
    else {
      const error = await promise.catch((e) => e)
      expect(error).toBeInstanceOf(OnchainSendInvalidRequestError)
      expect(error.message).toContain(String(MIN))
      expect(error.message).toContain(String(MAX))
      expect(t.backend.createOnchainMeltQuote).not.toHaveBeenCalled()
    }
  })

  it.each<[string, number | null, number | null, number]>([
    ['unknown min and max', null, null, 1],
    ['only a max', null, MAX, 1],
    ['only a min', MIN, null, 10_000_000],
  ])('%s: the unknown side is not enforced', async (_name, minSats, maxSats, amountSats) => {
    t = setup({ support: { supported: true, minSats, maxSats } })
    await expect(t.gateway.quote(request({ amountSats }))).resolves.toBeDefined()
  })

  it('an unsupported account rejects with OnchainSendUnsupportedError and creates no quote', async () => {
    t = setup({ support: { supported: false, minSats: null, maxSats: null } })
    await expect(t.gateway.quote(request())).rejects.toBeInstanceOf(OnchainSendUnsupportedError)
    expect(t.backend.createOnchainMeltQuote).not.toHaveBeenCalled()
  })

  it.each([AMOUNT - 1, AMOUNT + 1, 0])('a backend amount (%d) that differs from the request is an invalid request: no quote returned, address not in the message', async (amountSats) => {
    t = setup({ record: makeRecord({ amountSats }) })
    const error = await t.gateway.quote(request()).catch((e) => e)
    expect(error).toBeInstanceOf(OnchainSendInvalidRequestError)
    expect(error.message).not.toContain(P2WPKH)
  })

  it('a quote without fee options is an invalid request', async () => {
    t = setup({ record: makeRecord({ feeOptions: [] }) })
    await expect(t.gateway.quote(request())).rejects.toBeInstanceOf(OnchainSendInvalidRequestError)
  })

  it('a backend error (400 / code 50000) propagates unchanged', async () => {
    const boom = Object.assign(new Error('Payment backend error'), { name: 'MintOperationError', status: 400, code: 50000 })
    t.backend.createOnchainMeltQuote.mockRejectedValueOnce(boom)
    await expect(t.gateway.quote(request())).rejects.toBe(boom)
  })

  it('error messages never contain the address', async () => {
    t = setup({ support: { supported: true, minSats: MIN, maxSats: MAX } })
    const errors = await Promise.all([
      t.gateway.quote(request({ address: BAD_CHECKSUM })).catch((e) => e),
      t.gateway.quote(request({ amountSats: 1 })).catch((e) => e),
    ])
    for (const error of errors) expect(error.message).not.toContain(P2WPKH.slice(0, 12))
    expect(errors[0].message).not.toContain(BAD_CHECKSUM)
  })
})
