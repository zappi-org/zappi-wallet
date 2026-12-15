import { describe, it, expect, vi } from 'vitest'
import { sha256 } from '@noble/hashes/sha2.js'
import { InputParserService } from '@/core/services/input-parser.service'
import type { TokenCodec } from '@/core/ports/driven/token-codec.port'
import type { LnurlGateway } from '@/core/ports/driven/lnurl-gateway.port'
import type { AddressResolverUseCase } from '@/core/ports/driving/address-resolver.usecase'
import type { BitcoinNetwork } from '@/core/domain/bitcoin-address'
import type { InputType } from '@/core/domain/input-types'

// Vectors copied from the bitcoin-address tests
const MAINNET = {
  p2pkh: '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH',
  p2sh: '3CNHUhP3uyB9EUtRLsmvFUmvGdjGdkTxJw',
  p2wpkh: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
  p2wsh: 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3',
  p2tr: 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0',
}
const WPKH = MAINNET.p2wpkh
const REGTEST = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'
const BAD_CHECKSUM = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5'

type UriResult = ReturnType<TokenCodec['parseBitcoinUri']>

/** Codec that recognises nothing unless told so; parseBitcoinUri is keyed by the exact input. */
function makeParser(opts: { allowedNetworks?: readonly BitcoinNetwork[]; withOnchain?: boolean; uris?: Record<string, UriResult>; bolt11?: string } = {}) {
  const codec = {
    parseBitcoinUri: vi.fn((uri: string) => opts.uris?.[uri] ?? null),
    isBolt11: vi.fn((s: string) => s === opts.bolt11),
    decodeBolt11: vi.fn(() => ({ amountSats: 21, description: 'd', isExpired: false, expiry: 1, paymentHash: 'h' })),
    isCashuToken: vi.fn(() => false),
    isLightningAddress: vi.fn((s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)),
  } as unknown as TokenCodec
  const onchain = opts.withOnchain === false ? undefined : { sha256, allowedNetworks: opts.allowedNetworks ?? ['mainnet'] }
  return new InputParserService(codec, {} as LnurlGateway, {} as AddressResolverUseCase, onchain)
}
const classify = (input: string, opts?: Parameters<typeof makeParser>[0]) => makeParser(opts).detectAndClassify(input)
const onchainOf = (address: string, network: BitcoinNetwork = 'mainnet', extra: object = {}) => ({ type: 'onchain', address, network, ...extra })

describe('InputParserService onchain detection', () => {
  it.each(Object.entries(MAINNET))('bare mainnet %s address', (_type, address) => {
    expect(classify(address)).toStrictEqual(onchainOf(address))
  })

  it.each([
    ['upper-case bech32 (QR) is canonicalised to lower case', WPKH.toUpperCase(), WPKH],
    ['surrounding whitespace is trimmed', `  ${WPKH}\n`, WPKH],
  ])('%s', (_name, input, canonical) => {
    expect(classify(input)).toStrictEqual(onchainOf(canonical))
  })

  describe('bitcoin: URI', () => {
    it.each<[string, string, object]>([
      ['address only', `bitcoin:${WPKH}`, {}],
      ['amount', `bitcoin:${WPKH}?amount=0.001`, { amountSats: 100_000 }],
      ['amount, label and message', `bitcoin:${WPKH}?amount=0.00000001&label=Luke%20Jr&message=hi%20there`, { amountSats: 1, label: 'Luke Jr', message: 'hi there' }],
      ['upper-case scheme and address', `BITCOIN:${WPKH.toUpperCase()}?amount=1`, { amountSats: 100_000_000 }],
    ])('%s', (_name, uri, extra) => {
      expect(classify(uri)).toStrictEqual(onchainOf(WPKH, 'mainnet', extra))
    })

    it('keeps a cashu request carried by the URI', () => {
      const uri = `bitcoin:${WPKH}?creq=creqAabc`
      const result = classify(uri, { uris: { [uri]: { address: WPKH, cashuRequest: 'creqAabc' } } })
      expect(result).toMatchObject({ type: 'cashu-request', request: 'creqAabc' })
    })

    it('keeps a valid lightning invoice carried by the URI', () => {
      const uri = `bitcoin:${WPKH}?lightning=lnbc1abc`
      const result = classify(uri, { uris: { [uri]: { address: WPKH, lightning: 'lnbc1abc' } } })
      expect(result).toMatchObject({ type: 'bolt11', invoice: 'lnbc1abc', amountSats: 21 })
    })

    it.each([
      ['an unparsable amount', `bitcoin:${WPKH}?amount=abc`],
      ['an invalid address', `bitcoin:${BAD_CHECKSUM}`],
      ['an empty address', 'bitcoin:'],
    ])('%s is unknown, never throws', (_name, uri) => {
      expect(classify(uri)).toStrictEqual({ type: 'unknown', input: uri })
    })
  })

  describe('networks', () => {
    it.each<[string, readonly BitcoinNetwork[], boolean]>([
      ['mainnet only: regtest address is not allowed', ['mainnet'], false],
      ['regtest configured: regtest address is accepted', ['mainnet', 'regtest'], true],
    ])('%s', (_name, allowedNetworks, accepted) => {
      expect(classify(REGTEST, { allowedNetworks })).toStrictEqual(accepted ? onchainOf(REGTEST, 'regtest') : { type: 'unknown', input: REGTEST })
    })

    it('regtest-only config rejects a mainnet address', () => {
      expect(classify(WPKH, { allowedNetworks: ['regtest'] })).toStrictEqual({ type: 'unknown', input: WPKH })
    })

    it('a disallowed network inside a URI is unknown too', () => {
      const uri = `bitcoin:${REGTEST}?amount=1`
      expect(classify(uri)).toStrictEqual({ type: 'unknown', input: uri })
    })
  })

  describe('never steals what is already classified', () => {
    it.each<[string, string, InputType['type']]>([
      ['bolt11', 'lnbc1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq', 'bolt11'],
      ['lightning address', 'alice@example.com', 'email-address'],
      ['creq string', 'creqAabc', 'cashu-request'],
      ['lnurl', 'lnurl1dp68gurn8ghj7', 'lnurl'],
      ['plain amount', '1000', 'amount'],
    ])('%s stays %s', (_name, input, type) => {
      expect(classify(input, { bolt11: input.startsWith('lnbc') ? input : undefined }).type).toBe(type)
    })
  })

  it.each([['garbage', 'hello world'], ['bad checksum', BAD_CHECKSUM], ['empty', ''], ['truncated', WPKH.slice(0, 20)], ['testnet address', 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx']])('%s is unknown and does not throw', (_name, input) => {
    expect(classify(input)).toStrictEqual({ type: 'unknown', input })
  })

  it.each([
    ['bare address', WPKH],
    ['uri', `bitcoin:${WPKH}?amount=1`],
  ])('without the onchain dependency a %s is unchanged (unknown)', (_name, input) => {
    expect(classify(input, { withOnchain: false })).toStrictEqual({ type: 'unknown', input })
  })
})

describe('InputParserService.validateAsync onchain', () => {
  it.each<[string, object]>([
    ['address only', {}],
    ['all fields', { amountSats: 5_000, label: 'shop', message: 'order 7' }],
  ])('passes %s through unchanged without any network call', async (_name, extra) => {
    const parser = makeParser()
    const input = { type: 'onchain', address: WPKH, network: 'mainnet', ...extra } as InputType
    await expect(parser.validateAsync(input)).resolves.toStrictEqual({ type: 'onchain', address: WPKH, network: 'mainnet', ...extra })
  })
})
