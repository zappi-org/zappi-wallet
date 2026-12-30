import { describe, expect, it } from 'vitest'
import { notifyKeyPairOf } from '@/adapters/nostr/internal/notify-key'
import { decrypt, encrypt, getConversationKey, derivePublicKey } from '@/adapters/nostr/internal/nostr-crypto'
import {
  MAX_FRIENDS_TRIED,
  PUSH_CONTENT_MAX_AGE_MS,
  openPushContent,
  sealPushContent,
} from '@/adapters/nostr/internal/push-content'

const NOW = 1_700_000_000_000
const me = notifyKeyPairOf('0000000000000000000000000000000000000000000000000000000000000001')
const person = (n: number) => {
  const privateKeyHex = n.toString(16).padStart(64, '0')
  return { privateKeyHex, publicKeyHex: derivePublicKey(privateKeyHex) }
}
const alice = person(11)
const bob = person(22)
const carol = person(33)

const sealFrom = (who: { privateKeyHex: string }, sats = 1000, now = NOW) =>
  sealPushContent(who.privateKeyHex, me.publicKeyHex, { sats }, now)

describe('push content', () => {
  it('opens for the receiver and names the friend whose key made it', () => {
    const opened = openPushContent(me.privateKeyHex, [bob.publicKeyHex, alice.publicKeyHex], sealFrom(alice, 2500), NOW)
    expect(opened).toMatchObject({ from: alice.publicKeyHex, content: { sats: 2500 }, at: NOW })
    expect(opened?.id).toMatch(/^[0-9a-f]{16}$/)
  })

  it('gives each blob its own id and ciphertext', () => {
    const a = openPushContent(me.privateKeyHex, [alice.publicKeyHex], sealFrom(alice), NOW)
    const b = openPushContent(me.privateKeyHex, [alice.publicKeyHex], sealFrom(alice), NOW)
    expect(a?.id).not.toBe(b?.id)
  })

  it('cannot be written in a friend’s name: a blob from Bob is Bob’s, or nobody’s', () => {
    const fromBob = sealFrom(bob)
    expect(openPushContent(me.privateKeyHex, [alice.publicKeyHex], fromBob, NOW)).toBeNull()
    expect(openPushContent(me.privateKeyHex, [alice.publicKeyHex, bob.publicKeyHex], fromBob, NOW)?.from).toBe(bob.publicKeyHex)
  })

  it('does not open for someone who is not a friend', () => {
    expect(openPushContent(me.privateKeyHex, [alice.publicKeyHex, bob.publicKeyHex], sealFrom(carol), NOW)).toBeNull()
    expect(openPushContent(me.privateKeyHex, [], sealFrom(alice), NOW)).toBeNull()
  })

  it('does not open with another notify key, or for another receiver', () => {
    const blob = sealFrom(alice)
    expect(openPushContent(notifyKeyPairOf('0000000000000000000000000000000000000000000000000000000000000002').privateKeyHex, [alice.publicKeyHex], blob, NOW)).toBeNull()
    const forSomeoneElse = sealPushContent(alice.privateKeyHex, notifyKeyPairOf('0000000000000000000000000000000000000000000000000000000000000002').publicKeyHex, { sats: 5 }, NOW)
    expect(openPushContent(me.privateKeyHex, [alice.publicKeyHex], forSomeoneElse, NOW)).toBeNull()
  })

  it('drops a blob older than the day a push can wait, or from the future', () => {
    const old = sealFrom(alice, 1000, NOW - PUSH_CONTENT_MAX_AGE_MS - 1)
    expect(openPushContent(me.privateKeyHex, [alice.publicKeyHex], old, NOW)).toBeNull()
    const justInside = sealFrom(alice, 1000, NOW - PUSH_CONTENT_MAX_AGE_MS)
    expect(openPushContent(me.privateKeyHex, [alice.publicKeyHex], justInside, NOW)).not.toBeNull()
    const ahead = sealFrom(alice, 1000, NOW + 11 * 60 * 1000)
    expect(openPushContent(me.privateKeyHex, [alice.publicKeyHex], ahead, NOW)).toBeNull()
  })

  it('refuses garbage, a changed blob and an oversize one without throwing', () => {
    const blob = sealFrom(alice)
    const changed = blob.slice(0, -4) + (blob.endsWith('AAAA') ? 'BBBB' : 'AAAA')
    for (const bad of ['', 'not a blob', changed, 'A'.repeat(1025), blob + 'x']) {
      expect(openPushContent(me.privateKeyHex, [alice.publicKeyHex], bad, NOW)).toBeNull()
    }
    expect(openPushContent(me.privateKeyHex, ['zz', alice.publicKeyHex], blob, NOW)?.from).toBe(alice.publicKeyHex)
  })

  it('refuses to make content that is not a whole number of sats', () => {
    for (const sats of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2.2e15]) {
      expect(() => sealFrom(alice, sats)).toThrow(RangeError)
    }
  })

  describe('a blob that opens but says something this app never writes', () => {
    // Written by hand with the real keys, so only the content is wrong.
    const forge = (body: unknown) =>
      encrypt(JSON.stringify(body), getConversationKey(alice.privateKeyHex, me.publicKeyHex))
    const ok = { v: 1, t: NOW, i: 'ab'.repeat(8), a: 1000 }

    it('reads the well formed one, to make sure the cases below are about the content', () => {
      expect(openPushContent(me.privateKeyHex, [alice.publicKeyHex], forge(ok), NOW)).not.toBeNull()
      // And the helper really is the pair the sender uses.
      expect(decrypt(forge(ok), getConversationKey(me.privateKeyHex, alice.publicKeyHex))).toContain('"a":1000')
    })

    it.each([
      ['another version', { ...ok, v: 2 }],
      ['no amount', { ...ok, a: undefined }],
      ['a text amount', { ...ok, a: '1000' }],
      ['a fractional amount', { ...ok, a: 1.5 }],
      ['a negative amount', { ...ok, a: -5 }],
      ['no time', { ...ok, t: undefined }],
      ['a text time', { ...ok, t: String(NOW) }],
      ['a short id', { ...ok, i: 'ab' }],
      ['an upper case id', { ...ok, i: 'AB'.repeat(8) }],
      ['not an object', 7],
      ['null', null],
    ])('refuses %s', (_name, body) => {
      expect(openPushContent(me.privateKeyHex, [alice.publicKeyHex], forge(body), NOW)).toBeNull()
    })

    it('refuses text that is not JSON', () => {
      const raw = encrypt('not json', getConversationKey(alice.privateKeyHex, me.publicKeyHex))
      expect(openPushContent(me.privateKeyHex, [alice.publicKeyHex], raw, NOW)).toBeNull()
    })
  })

  it('tries only so many friends, so a very long list cannot hold the service worker', () => {
    const many = Array.from({ length: MAX_FRIENDS_TRIED + 5 }, (_, i) => person(1000 + i).publicKeyHex)
    const blob = sealFrom(alice)
    expect(openPushContent(me.privateKeyHex, [...many, alice.publicKeyHex], blob, NOW)).toBeNull()
    expect(openPushContent(me.privateKeyHex, [...many.slice(0, MAX_FRIENDS_TRIED - 1), alice.publicKeyHex], blob, NOW)?.from).toBe(alice.publicKeyHex)
  })
})
