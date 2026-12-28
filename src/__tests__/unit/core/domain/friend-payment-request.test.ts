import { describe, it, expect } from 'vitest'
import { nip19 } from 'nostr-tools'
import { bech32 } from '@scure/base'
import { TokenCodecAdapter } from '@/adapters/codec/token-codec.adapter'
import { PAYMENT_REQUEST_LIMITS, readPaymentRequest } from '@/core/domain/friend-payment-request'
import type { ParsedCashuRequest } from '@/core/domain/input-types'

const FRIEND = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)
const npub = (hex: string) => nip19.npubEncode(hex)
const nprofile = (hex: string) => nip19.nprofileEncode({ pubkey: hex, relays: ['wss://r.example'] })

const parsed = (over: Partial<ParsedCashuRequest> = {}): ParsedCashuRequest => ({
  id: 'req-1', amount: 100, unit: 'sat', mints: ['https://m.example'], description: 'lunch',
  transports: [{ type: 'nostr', target: nprofile(FRIEND) }], hasNostrTransport: true, hasPostTransport: false, ...over,
})
const read = (p: ParsedCashuRequest, content: unknown = 'creqA...', from = FRIEND) => readPaymentRequest(content, from, () => p)

describe('readPaymentRequest', () => {
  it('keeps what the pay flow and the list need', () => {
    expect(read(parsed())).toEqual({
      ok: true,
      value: { requestId: 'req-1', creq: 'creqA...', amount: 100, unit: 'sat', mints: ['https://m.example'], description: 'lunch' },
    })
  })

  it('accepts a request made by this wallet’s own codec, whose target is an nprofile', () => {
    const codec = new TokenCodecAdapter()
    const made = codec.createNostrPaymentRequest({ amount: 21, unit: 'sat', mints: ['https://m.example'], pubkey: nprofile(FRIEND), description: 'coffee' })

    const result = readPaymentRequest(made.request, FRIEND, (c) => codec.decodePaymentRequest(c))

    expect(result).toMatchObject({ ok: true, value: { requestId: made.id, amount: 21, description: 'coffee' } })
  })

  it('accepts a target written as a plain npub', () => {
    expect(read(parsed({ transports: [{ type: 'nostr', target: npub(FRIEND) }] })).ok).toBe(true)
  })

  it.each([
    ['another person’s nprofile', [{ type: 'nostr', target: nprofile(OTHER) }]],
    ['another person’s npub', [{ type: 'nostr', target: npub(OTHER) }]],
    ['one right and one wrong target', [{ type: 'nostr', target: nprofile(FRIEND) }, { type: 'nostr', target: nprofile(OTHER) }]],
    ['a target that is not an address', [{ type: 'nostr', target: 'not-an-address' }]],
    ['a hex key, which a creq does not carry', [{ type: 'nostr', target: FRIEND }]],
  ])('refuses a request that would pay %s', (_name, transports) => {
    expect(read(parsed({ transports }))).toEqual({ ok: false, error: 'not-from-sender' })
  })

  it('refuses a request with an HTTP transport, which the friend’s name would not cover', () => {
    const result = read(parsed({ hasPostTransport: true, transports: [{ type: 'nostr', target: nprofile(FRIEND) }, { type: 'post', target: 'https://evil.example' }] }))

    expect(result).toEqual({ ok: false, error: 'unsupported' })
  })

  it('refuses an address that names two keys, which decoders read differently', () => {
    const bytes = (hex: string) => Array.from({ length: 32 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16))
    const raw = new Uint8Array([0, 32, ...bytes(OTHER), 0, 32, ...bytes(FRIEND)])
    const words = bech32.toWords(raw)
    const forged = bech32.encode('nprofile', words, 5000)

    expect(nip19.decode(forged as `nprofile1${string}`)).toMatchObject({ data: { pubkey: OTHER } })
    expect(read(parsed({ transports: [{ type: 'nostr', target: forged }] }))).toEqual({ ok: false, error: 'not-from-sender' })
  })

  it.each([
    ['a lock condition', { nut10: { kind: 'P2PK', data: OTHER } }],
    ['a locking key', { p2pkPubkey: OTHER }],
  ])('refuses a request carrying %s', (_name, over) => {
    expect(read(parsed(over))).toEqual({ ok: false, error: 'unsupported' })
  })

  it('refuses a request with no transport at all', () => {
    expect(read(parsed({ transports: [], hasNostrTransport: false }))).toEqual({ ok: false, error: 'unsupported' })
  })

  it.each([
    ['no amount', { amount: undefined }],
    ['a zero amount', { amount: 0 }],
    ['a negative amount', { amount: -5 }],
    ['a fractional amount', { amount: 1.5 }],
    ['an amount past the safe range', { amount: Number.MAX_SAFE_INTEGER + 1 }],
    ['no id', { id: '' }],
  ])('refuses %s', (_name, over) => {
    expect(read(parsed(over))).toEqual({ ok: false, error: 'malformed' })
  })

  it('refuses a unit other than sat', () => {
    expect(read(parsed({ unit: 'usd' }))).toEqual({ ok: false, error: 'unsupported' })
    expect(read(parsed({ unit: 'SAT' })).ok).toBe(true)
  })

  it.each([['an object', {}], ['a number', 5], ['null', null]])('refuses content that is %s', (_name, content) => {
    expect(read(parsed(), content)).toEqual({ ok: false, error: 'malformed' })
  })

  it('refuses content that is too large, before decoding it', () => {
    let decoded = false
    const result = readPaymentRequest('x'.repeat(PAYMENT_REQUEST_LIMITS.content + 1), FRIEND, () => { decoded = true; return parsed() })

    expect(result).toEqual({ ok: false, error: 'too-large' })
    expect(decoded).toBe(false)
  })

  it('refuses content the decoder cannot read', () => {
    expect(readPaymentRequest('garbage', FRIEND, () => { throw new Error('bad creq') })).toEqual({ ok: false, error: 'malformed' })
  })

  it('cuts a long description and drops an empty one', () => {
    const long = read(parsed({ description: ` ${'d'.repeat(500)} ` }))
    expect(long.ok && long.value.description).toHaveLength(PAYMENT_REQUEST_LIMITS.description)
    const empty = read(parsed({ description: '   ' }))
    expect(empty.ok && 'description' in empty.value).toBe(false)
  })

  it('strips control and direction characters from the description', () => {
    const result = read(parsed({ description: 'pay\u202e 1\u0000 sat\n now' }))

    expect(result.ok && result.value.description).toBe('pay 1 sat now')
  })

  it('keeps only http and https mints', () => {
    const result = read(parsed({ mints: ['https://a.example', 'http://b.example', 'ftp://c.example', 'javascript:alert(1)', 'a.example'] }))

    expect(result.ok && result.value.mints).toEqual(['https://a.example', 'http://b.example'])
  })

  it('keeps only the first mints up to the limit', () => {
    const mints = Array.from({ length: 30 }, (_, i) => `https://m${i}.example`)
    const result = read(parsed({ mints }))

    expect(result.ok && result.value.mints).toHaveLength(PAYMENT_REQUEST_LIMITS.mints)
  })
})
