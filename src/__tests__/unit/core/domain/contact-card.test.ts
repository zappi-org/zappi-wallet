import { describe, it, expect } from 'vitest'
import { RELATION_FUTURE_TOLERANCE_MS } from '@/core/domain/relation'
import { CARD_LIMITS, CARD_TTL_MS, buildContactCard, parseContactCard, serializeContactCard, type ContactCard } from '@/core/domain/contact-card'

const NOW = 1_700_000_000_000
const card = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({
    version: 1,
    seq: NOW - 1000,
    expiresAt: NOW + 86_400_000,
    mints: ['https://mint.example'],
    relays: ['wss://relay.example'],
    ...over,
  })
const parse = (content: string) => parseContactCard(content, NOW)

describe('parseContactCard', () => {
  it('reads a card and gives it back unchanged through serialize', () => {
    const result = parse(card({ preferredMint: 'https://mint.example', inboxPub: 'a'.repeat(64) }))
    expect(result.ok).toBe(true)
    const value = (result as { value: ContactCard }).value
    expect(value).toEqual({
      version: 1,
      seq: NOW - 1000,
      expiresAt: NOW + 86_400_000,
      mints: ['https://mint.example'],
      preferredMint: 'https://mint.example',
      relays: ['wss://relay.example'],
      inboxPub: 'a'.repeat(64),
    })
    expect(parse(serializeContactCard(value))).toEqual({ ok: true, value })
  })

  it('ignores fields it does not know, so a later version can add some', () => {
    expect(parse(card({ pushTarget: 'x', extra: { a: 1 } })).ok).toBe(true)
  })

  it('cleans the lists: https only after normalizing, no duplicates, trailing slash off relays', () => {
    const result = parse(card({ mints: ['mint.example/', 'https://mint.example', 'HTTPS://other.example'], relays: ['wss://r.example/', 'wss://r.example'] }))
    expect(result).toMatchObject({ ok: true, value: { mints: ['https://mint.example', 'HTTPS://other.example'], relays: ['wss://r.example'] } })
  })

  it.each([
    ['not json', 'nope', 'malformed'],
    ['a list', '[]', 'malformed'],
    ['no version', JSON.stringify({ seq: 1 }), 'malformed'],
    ['version 0', card({ version: 0 }), 'malformed'],
    ['a newer version', card({ version: 2 }), 'newer-version'],
    ['expired', card({ expiresAt: NOW }), 'expired'],
    ['no expiry', card({ expiresAt: undefined }), 'invalid-field'],
    ['a fractional seq', card({ seq: 1.5 }), 'invalid-field'],
    ['a zero seq', card({ seq: 0 }), 'invalid-field'],
    ['an http mint', card({ mints: ['http://mint.example'] }), 'invalid-field'],
    ['a ws relay', card({ relays: ['ws://relay.example'] }), 'invalid-field'],
    ['a bad mint in the list', card({ mints: ['https://ok.example', 42] }), 'invalid-field'],
    ['mints not a list', card({ mints: 'https://mint.example' }), 'invalid-field'],
    ['a bad preferred mint', card({ preferredMint: 'http://x.example' }), 'invalid-field'],
    ['an upper-case inbox key', card({ inboxPub: 'A'.repeat(64) }), 'invalid-field'],
    ['a short inbox key', card({ inboxPub: 'abc' }), 'invalid-field'],
    ['too many mints', card({ mints: Array.from({ length: CARD_LIMITS.mints + 1 }, (_, i) => `https://m${i}.example`) }), 'invalid-field'],
    ['too many relays', card({ relays: Array.from({ length: CARD_LIMITS.relays + 1 }, (_, i) => `wss://r${i}.example`) }), 'invalid-field'],
    ['too large', card({ pad: 'x'.repeat(CARD_LIMITS.content) }), 'too-large'],
    ['a seq further ahead than the clock tolerance', card({ seq: NOW + RELATION_FUTURE_TOLERANCE_MS + 1 }), 'invalid-field'],
  ])('rejects %s', (_name, content, error) => {
    expect(parse(content)).toEqual({ ok: false, error })
  })

  it('accepts a seq as far ahead as the clock tolerance', () => {
    expect(parse(card({ seq: NOW + RELATION_FUTURE_TOLERANCE_MS })).ok).toBe(true)
  })

  it('rejects content that is not a string, even when its length looks small', () => {
    expect(parseContactCard([card()] as unknown as string, NOW)).toEqual({ ok: false, error: 'malformed' })
  })

  it('treats relays that differ only in case as one', () => {
    expect(parse(card({ relays: ['wss://R.example', 'wss://r.example'] }))).toMatchObject({ ok: true, value: { relays: ['wss://R.example'] } })
  })

  it('accepts the most mints and relays allowed', () => {
    const mints = Array.from({ length: CARD_LIMITS.mints }, (_, i) => `https://m${i}.example`)
    const relays = Array.from({ length: CARD_LIMITS.relays }, (_, i) => `wss://r${i}.example`)
    expect(parse(card({ mints, relays }))).toMatchObject({ ok: true, value: { mints, relays } })
  })
})

describe('buildContactCard', () => {
  it('makes a card its readers accept, valid for the card lifetime', () => {
    const built = buildContactCard({ mints: ['https://a.example'], relays: ['wss://r.example'] }, NOW)

    expect(built).toEqual({ version: 1, seq: NOW, expiresAt: NOW + CARD_TTL_MS, mints: ['https://a.example'], relays: ['wss://r.example'] })
    expect(parseContactCard(serializeContactCard(built), NOW)).toEqual({ ok: true, value: built })
  })

  describe('the receive key', () => {
    const KEY = 'ab'.repeat(32)

    it('has none unless one is given', () => {
      expect(buildContactCard({ mints: [], relays: [] }, NOW)).not.toHaveProperty('inboxPub')
    })

    it('carries the one given, and a reader gets it back', () => {
      const built = buildContactCard({ mints: [], relays: [], inboxPub: KEY }, NOW)

      expect(built.inboxPub).toBe(KEY)
      expect(parseContactCard(serializeContactCard(built), NOW)).toEqual({ ok: true, value: built })
    })

    it.each([['an npub-shaped text', 'npub1abc'], ['too short', 'ab'.repeat(31)], ['capitals', 'AB'.repeat(32)], ['empty', '']])(
      'leaves out a key that is %s, since a reader would refuse the whole card',
      (_name, bad) => {
        expect(buildContactCard({ mints: [], relays: [], inboxPub: bad }, NOW)).not.toHaveProperty('inboxPub')
      },
    )
  })

  it('leaves out what a reader would reject and what repeats, instead of failing', () => {
    const built = buildContactCard(
      { mints: ['http://plain.example', 'mint.example/', 'https://mint.example', 'not a url'], relays: ['ws://plain.example', 'wss://R.example', 'wss://r.example'] },
      NOW,
    )

    expect(built.mints).toEqual(['https://mint.example'])
    expect(built.relays).toEqual(['wss://R.example'])
  })

  it('cuts the lists to the limits', () => {
    const many = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i))
    const built = buildContactCard({ mints: many(30, (i) => `https://m${i}.example`), relays: many(30, (i) => `wss://r${i}.example`) }, NOW)

    expect(built.mints).toHaveLength(CARD_LIMITS.mints)
    expect(built.relays).toHaveLength(CARD_LIMITS.relays)
    expect(parseContactCard(serializeContactCard(built), NOW).ok).toBe(true)
  })
})
