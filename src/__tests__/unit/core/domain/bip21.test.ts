import { describe, it, expect } from 'vitest'
import { MAX_AMOUNT_SATS, formatBip21, parseBip21 } from '@/core/domain/bip21'
import type { Bip21ErrorCode, ParsedBip21 } from '@/core/domain/bip21'

const ADDR = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const LEGACY = '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH'

// A string expectation is an error code, an object is the exact parsed value.
type Expected = Bip21ErrorCode | ParsedBip21

function expectUri(uri: string, expected: Expected) {
  const r = parseBip21(uri)
  expect(r).toEqual(typeof expected === 'string' ? { ok: false, error: { code: expected } } : { ok: true, value: expected })
}

const withQuery = (query: string) => `bitcoin:${ADDR}?${query}`

const URIS: [string, string, Expected][] = [
  // address and scheme
  ['bech32 address only', `bitcoin:${ADDR}`, { address: ADDR }],
  ['legacy base58 address only', `bitcoin:${LEGACY}`, { address: LEGACY }],
  ['uppercase address preserved verbatim', `bitcoin:${ADDR.toUpperCase()}`, { address: ADDR.toUpperCase() }],
  ['mixed-case address preserved verbatim', 'bitcoin:Bc1QwXyZ', { address: 'Bc1QwXyZ' }],
  ['invalid address is not validated here', 'bitcoin:not-an-address', { address: 'not-an-address' }],
  ['trailing "?" with no params', `bitcoin:${ADDR}?`, { address: ADDR }],
  ['scheme BITCOIN:', `BITCOIN:${ADDR}`, { address: ADDR }],
  ['scheme Bitcoin:', `Bitcoin:${ADDR}`, { address: ADDR }],
  ['scheme bItCoIn:', `bItCoIn:${ADDR}`, { address: ADDR }],
  ['bitcoin:// authority form', `bitcoin://${ADDR}`, 'NOT_BIP21'],
  ['lightning: scheme', 'lightning:lnbc1abc', 'NOT_BIP21'],
  ['https: scheme', `https://example.com/${ADDR}`, 'NOT_BIP21'],
  ['litecoin: scheme', `litecoin:${ADDR}`, 'NOT_BIP21'],
  ['bare address', ADDR, 'NOT_BIP21'],
  ['empty string', '', 'NOT_BIP21'],
  ['scheme name without colon', 'bitcoin', 'NOT_BIP21'],
  ['empty address', 'bitcoin:', 'EMPTY_ADDRESS'],
  ['empty address, upper-case scheme', 'BITCOIN:', 'EMPTY_ADDRESS'],
  ['empty address with params (address ends at "?")', 'bitcoin:?amount=1', 'EMPTY_ADDRESS'],

  // label and message
  ['label with %20', withQuery('label=Luke%20Jr'), { address: ADDR, label: 'Luke Jr' }],
  ['message with %20 and %26', withQuery('message=Donation%20for%20project%20xyz%26more'), { address: ADDR, message: 'Donation for project xyz&more' }],
  ['label with utf-8 percent encoding', withQuery('label=%EC%BB%A4%ED%94%BC'), { address: ADDR, label: '커피' }],
  ['label with %3D and %3F', withQuery('label=a%3Db%3Fc'), { address: ADDR, label: 'a=b?c' }],
  ['plain label', withQuery('label=coffee'), { address: ADDR, label: 'coffee' }],
  ['empty label is returned as-is', withQuery('label='), { address: ADDR, label: '' }],
  ['amount, label and message together', withQuery('amount=0.001&label=Luke%20Jr&message=Hi%21'), { address: ADDR, amountSats: 100_000, label: 'Luke Jr', message: 'Hi!' }],
  ['param order does not matter', withQuery('message=m&label=l&amount=2'), { address: ADDR, amountSats: 200_000_000, label: 'l', message: 'm' }],

  // malformed percent encoding
  ['bare % in label', withQuery('label=100%'), 'NOT_BIP21'],
  ['%zz in message', withQuery('message=%zz'), 'NOT_BIP21'],
  ['truncated escape', withQuery('label=%4'), 'NOT_BIP21'],
  ['invalid utf-8 sequence', withQuery('label=%FF'), 'NOT_BIP21'],
  ['malformed encoding in an unknown param', withQuery('foo=%'), 'NOT_BIP21'],
  ['malformed encoding in a key', withQuery('%=1'), 'NOT_BIP21'],

  // required and unknown params
  ['req-foo', withQuery('req-foo=1'), 'UNSUPPORTED_REQUIRED_PARAM'],
  ['req-foo without value', withQuery('req-foo'), 'UNSUPPORTED_REQUIRED_PARAM'],
  ['req-network', withQuery('req-network=regtest'), 'UNSUPPORTED_REQUIRED_PARAM'],
  ['req- after a valid amount', withQuery('amount=1&req-bar=2'), 'UNSUPPORTED_REQUIRED_PARAM'],
  ['req- before a valid amount', withQuery('req-bar=2&amount=1'), 'UNSUPPORTED_REQUIRED_PARAM'],
  ['unknown param is ignored', withQuery('foo=bar'), { address: ADDR }],
  ['lightning fallback is ignored', withQuery('lightning=lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqf'), { address: ADDR }],
  ['several unknown params are ignored', withQuery('a=1&b=2&c=3'), { address: ADDR }],
  ['"required" without the req- prefix is ignored', withQuery('required=1'), { address: ADDR }],
  ['known params survive an ignored lightning param', withQuery('amount=0.5&lightning=lnbc1xyz'), { address: ADDR, amountSats: 50_000_000 }],
  ['empty segments are skipped', withQuery('amount=1&&label=x&'), { address: ADDR, amountSats: 100_000_000, label: 'x' }],

  // duplicate and valueless amount
  ['duplicate amount, same value', withQuery('amount=1&amount=1'), 'INVALID_AMOUNT'],
  ['duplicate amount, different values', withQuery('amount=1&amount=2'), 'INVALID_AMOUNT'],
  ['duplicate amount separated by other params', withQuery('amount=1&label=x&amount=2'), 'INVALID_AMOUNT'],
  ['amount without a value', withQuery('amount'), 'INVALID_AMOUNT'],
  ['percent-encoded amount is decoded before validation', withQuery('amount=0%2E5'), { address: ADDR, amountSats: 50_000_000 }],
]

describe('parseBip21', () => {
  it.each(URIS)('%s', (_name, uri, expected) => expectUri(uri, expected))

  it('omits amountSats when there is no amount param', () => {
    const r = parseBip21(withQuery('label=x'))
    expect(r.ok && 'amountSats' in r.value).toBe(false)
  })
})

describe('parseBip21: amount to satoshis', () => {
  // [BTC string, sats or INVALID_AMOUNT]; conversion must be exact (no float error)
  const AMOUNTS: [string, number | 'INVALID_AMOUNT'][] = [
    ['0.001', 100_000],
    ['1', 100_000_000],
    ['0.00000001', 1],
    ['0.5', 50_000_000],
    ['0.1', 10_000_000],
    ['0.3', 30_000_000],
    ['0.29', 29_000_000],
    ['1.10', 110_000_000],
    ['0.12345678', 12_345_678],
    ['00.5', 50_000_000],
    ['0.00000010', 10],
    ['21000000', 2_100_000_000_000_000],
    ['20999999.12345678', 2_099_999_912_345_678],
    ['20999999.99999999', 2_099_999_999_999_999],
    ['21000000.00000001', 'INVALID_AMOUNT'], // above the 21M BTC cap
    ['92233720368.54775807', 'INVALID_AMOUNT'],
    ['0.000000001', 'INVALID_AMOUNT'], // 9 decimals
    ['1.123456789', 'INVALID_AMOUNT'], // 9 decimals
    ['0', 'INVALID_AMOUNT'],
    ['0.00000000', 'INVALID_AMOUNT'],
    ['-1', 'INVALID_AMOUNT'],
    ['+1', 'INVALID_AMOUNT'],
    ['1e-3', 'INVALID_AMOUNT'],
    ['1E3', 'INVALID_AMOUNT'],
    ['.5', 'INVALID_AMOUNT'],
    ['1.', 'INVALID_AMOUNT'],
    ['0,5', 'INVALID_AMOUNT'],
    ['1,000.5', 'INVALID_AMOUNT'],
    [',', 'INVALID_AMOUNT'],
    ['', 'INVALID_AMOUNT'],
    ['abc', 'INVALID_AMOUNT'],
    ['1 0', 'INVALID_AMOUNT'],
    ['0x10', 'INVALID_AMOUNT'],
    ['1.2.3', 'INVALID_AMOUNT'],
    ['999999999999999999', 'INVALID_AMOUNT'], // beyond the safe-integer range
  ]

  it.each(AMOUNTS)('amount=%j', (amount, expected) => {
    expectUri(withQuery(`amount=${amount}`), typeof expected === 'number' ? { address: ADDR, amountSats: expected } : expected)
  })
})

describe('formatBip21', () => {
  const CAP = 2_100_000_000_000_000

  it('exports the 21M BTC cap as MAX_AMOUNT_SATS', () => {
    expect(MAX_AMOUNT_SATS).toBe(CAP)
  })
  type Opts = Parameters<typeof formatBip21>[1]

  // [name, opts, expected uri]; param order is amount, label, message
  const URIS_OUT: [string, Opts, string][] = [
    ['address only', undefined, `bitcoin:${ADDR}`],
    ['empty opts', {}, `bitcoin:${ADDR}`],
    ['amount only', { amountSats: 100_000 }, `bitcoin:${ADDR}?amount=0.001`],
    ['label with a space', { label: 'Luke Jr' }, `bitcoin:${ADDR}?label=Luke%20Jr`],
    ['message with reserved chars', { message: 'a&b=c?d' }, `bitcoin:${ADDR}?message=a%26b%3Dc%3Fd`],
    ['utf-8 label', { label: '커피' }, `bitcoin:${ADDR}?label=%EC%BB%A4%ED%94%BC`],
    ['empty label and message are omitted', { label: '', message: '' }, `bitcoin:${ADDR}`],
    ['all params in order amount, label, message', { message: 'm', amountSats: 1, label: 'l' }, `bitcoin:${ADDR}?amount=0.00000001&label=l&message=m`],
  ]
  it.each(URIS_OUT)('%s', (_name, opts, uri) => {
    expect(formatBip21(ADDR, opts)).toBe(uri)
  })

  it('does not encode the address', () => {
    expect(formatBip21('Bc1Q+/=', { label: 'x' })).toBe('bitcoin:Bc1Q+/=?label=x')
  })

  // exact integer arithmetic: no float, no trailing zeros, no exponent
  it.each<[number, string]>([
    [1, '0.00000001'],
    [10, '0.0000001'],
    [100_000_000, '1'],
    [150_000_000, '1.5'],
    [123_456_789, '1.23456789'],
    [CAP, '21000000'],
    [CAP - 1, '20999999.99999999'],
  ])('%i sats => amount=%s', (sats, btc) => {
    expect(formatBip21(ADDR, { amountSats: sats })).toBe(`bitcoin:${ADDR}?amount=${btc}`)
  })

  it.each<[string, number]>([
    ['zero', 0],
    ['negative', -1],
    ['fractional', 1.5],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['above the 21M BTC cap', CAP + 1],
    ['above the safe-integer range', Number.MAX_SAFE_INTEGER + 2],
  ])('throws RangeError for %s amount', (_name, sats) => {
    expect(() => formatBip21(ADDR, { amountSats: sats })).toThrow(RangeError)
  })

  const ROUND_TRIP: [string, string, NonNullable<Opts>][] = [
    ['bech32 amount only', ADDR, { amountSats: 123_456_789 }],
    ['legacy with all params', LEGACY, { amountSats: 1, label: 'Luke Jr', message: 'Donation & more?' }],
    ['max amount', ADDR, { amountSats: CAP }],
    ['unicode label and message', ADDR, { label: '커피 ☕', message: '100%' }],
    ['no params', ADDR, {}],
  ]
  it.each(ROUND_TRIP)('round trip through parseBip21: %s', (_name, address, opts) => {
    expect(parseBip21(formatBip21(address, opts))).toEqual({ ok: true, value: { address, ...opts } })
  })
})
