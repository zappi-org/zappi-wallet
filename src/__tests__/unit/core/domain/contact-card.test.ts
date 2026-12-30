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

describe('push target on the card', () => {
  // 1,084 bytes as base64: 1,446 characters and "=="
  const TARGET = 'A'.repeat(1446) + '=='
  const source = { mints: ['https://mint.example'], relays: ['wss://relay.example'] }

  it('puts a well-formed target on my card and leaves it off otherwise', () => {
    expect(buildContactCard({ ...source, pushTarget: TARGET }, NOW).pushTarget).toBe(TARGET)
    expect(buildContactCard(source, NOW)).not.toHaveProperty('pushTarget')
    // the last one has a stray bit set in the final data character: not what any sealer writes
    for (const bad of ['', 'abc', TARGET + 'A', 'A'.repeat(1448), 'A'.repeat(1445) + '$==', TARGET.replace('==', '=A'), 'A'.repeat(1445) + 'B==']) {
      expect(buildContactCard({ ...source, pushTarget: bad }, NOW)).not.toHaveProperty('pushTarget')
    }
  })

  it('gives up the target before the card would be too large for a friend to read', () => {
    const room = (n: number) => ({ mints: [`https://mint.example/p${'p'.repeat(n)}`], relays: source.relays })
    const base = serializeContactCard(buildContactCard(room(0), NOW)).length
    const extra = serializeContactCard(buildContactCard({ ...room(0), pushTarget: TARGET }, NOW)).length - base
    // just enough room: the target stays; one character short: it goes and the card still fits
    const fits = buildContactCard({ ...room(CARD_LIMITS.content - base - extra), pushTarget: TARGET }, NOW)
    expect(fits.pushTarget).toBe(TARGET)
    expect(serializeContactCard(fits).length).toBe(CARD_LIMITS.content)
    const over = buildContactCard({ ...room(CARD_LIMITS.content - base - extra + 1), pushTarget: TARGET }, NOW)
    expect(over).not.toHaveProperty('pushTarget')
    expect(serializeContactCard(over).length).toBeLessThanOrEqual(CARD_LIMITS.content)
  })

  it('reads a friend\'s target, and ignores a malformed one without refusing the card', () => {
    const ok = parse(card({ pushTarget: TARGET }))
    expect((ok as { value: ContactCard }).value.pushTarget).toBe(TARGET)
    for (const bad of ['short', 5, null, TARGET + 'A', ['x']]) {
      const read = parse(card({ pushTarget: bad }))
      expect(read.ok).toBe(true)
      expect((read as { value: ContactCard }).value).not.toHaveProperty('pushTarget')
    }
  })

  it('reads a card from an app that does not know the field the same as before', () => {
    const read = parse(card())
    expect((read as { value: ContactCard }).value).not.toHaveProperty('pushTarget')
  })

  it('round trips through serialize and parse', () => {
    const mine = buildContactCard({ ...source, pushTarget: TARGET }, NOW)
    const again = parse(serializeContactCard(mine))
    expect((again as { value: ContactCard }).value).toEqual(mine)
  })
})


describe('notify key on the card', () => {
  const KEY = 'ab'.repeat(32)
  const source = { mints: ['https://mint.example'], relays: ['wss://relay.example'] }

  it('names the key when it is one, and leaves it out otherwise', () => {
    expect(buildContactCard({ ...source, notifyPub: KEY }, NOW).notifyPub).toBe(KEY)
    expect(buildContactCard(source, NOW)).not.toHaveProperty('notifyPub')
    for (const bad of ['', 'xyz', 'AB'.repeat(32), 'ab'.repeat(31), 'ab'.repeat(33)]) {
      expect(buildContactCard({ ...source, notifyPub: bad }, NOW)).not.toHaveProperty('notifyPub')
    }
  })

  it('is read from a friend’s card, and a malformed one is dropped without failing the card', () => {
    const ok = parse(card({ notifyPub: KEY }))
    expect((ok as { value: ContactCard }).value.notifyPub).toBe(KEY)

    for (const bad of ['xyz', 7, null, 'AB'.repeat(32)]) {
      const result = parse(card({ notifyPub: bad, inboxPub: 'c'.repeat(64) }))
      expect(result.ok).toBe(true)
      const value = (result as { value: ContactCard }).value
      expect(value).not.toHaveProperty('notifyPub')
      expect(value.inboxPub).toBe('c'.repeat(64))
    }
  })

  it('does not stop a card from reaching an app that does not know it', () => {
    const value = (parse(card({ notifyPub: KEY })) as { value: ContactCard }).value
    expect(JSON.parse(serializeContactCard(value)).notifyPub).toBe(KEY)
  })
})
