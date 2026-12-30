import { describe, expect, test } from 'bun:test'
import { generateSecretKey, nip59, verifyEvent } from 'nostr-tools'
import { pushServerPubkey, sealPushTarget } from '../src/push-target.ts'
import {
  MAX_TRIGGER_TEXT_CHARS,
  PUSH_TRIGGER_KIND,
  buildPushTrigger,
  createPushTriggerWrap,
  isSealedPushTarget,
  parsePushTrigger,
} from '../src/trigger.ts'

const server = generateSecretKey()
const serverPub = pushServerPubkey(server)
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const target = () =>
  sealPushTarget(serverPub, {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    keys: { p256dh: b64url(Uint8Array.from([4, ...crypto.getRandomValues(new Uint8Array(64))])), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) },
  })
const NOW = 1_700_000_000

describe('push trigger content', () => {
  test('carries the target, and the text when there is one', () => {
    const t = target()
    expect(parsePushTrigger(buildPushTrigger({ target: t }))).toEqual({ target: t })
    expect(parsePushTrigger(buildPushTrigger({ target: t, text: 'c2VhbGVk' }))).toEqual({ target: t, text: 'c2VhbGVk' })
  })

  test('only a sealed target counts as one', () => {
    expect(isSealedPushTarget(target())).toBe(true)
    for (const bad of ['', 'x', 'A'.repeat(1448), target().slice(0, -1), target() + 'A', 7, null, undefined]) {
      expect(isSealedPushTarget(bad)).toBe(false)
    }
  })

  test('refuses to build what the server would refuse', () => {
    expect(() => buildPushTrigger({ target: 'nope' })).toThrow(TypeError)
    expect(() => buildPushTrigger({ target: target(), text: '' })).toThrow(RangeError)
    expect(() => buildPushTrigger({ target: target(), text: 'x'.repeat(MAX_TRIGGER_TEXT_CHARS + 1) })).toThrow(RangeError)
    expect(buildPushTrigger({ target: target(), text: 'x'.repeat(MAX_TRIGGER_TEXT_CHARS) })).toContain('"c"')
  })

  test('reads nothing from content that is not a trigger', () => {
    const t = target()
    for (const bad of [
      '', 'not json', '[]', 'null', '7',
      JSON.stringify({ v: 2, t }),
      JSON.stringify({ v: 1 }),
      JSON.stringify({ v: 1, t: 'x' }),
      JSON.stringify({ v: 1, t, c: '' }),
      JSON.stringify({ v: 1, t, c: 5 }),
      JSON.stringify({ v: 1, t, c: '\u0000'.repeat(500) }),
      JSON.stringify({ v: 1, t, c: 'not base64!' }),
      JSON.stringify({ v: 1, t, c: 'x'.repeat(MAX_TRIGGER_TEXT_CHARS + 1) }),
      'x'.repeat(100_000),
    ]) {
      expect(parsePushTrigger(bad)).toBeNull()
    }
  })

  test('ignores a field it does not know', () => {
    const t = target()
    expect(parsePushTrigger(JSON.stringify({ v: 1, t, later: 1 }))).toEqual({ target: t })
  })
})

describe('createPushTriggerWrap', () => {
  test('is a signed gift wrap to the server, dated now, that only the server opens', () => {
    const t = target()
    const wrap = createPushTriggerWrap(serverPub, { target: t, text: 'c2VhbGVk' }, NOW)

    expect(wrap.kind).toBe(1059)
    expect(wrap.created_at).toBe(NOW)
    expect(wrap.tags).toEqual([['p', serverPub]])
    expect(verifyEvent(wrap as Parameters<typeof verifyEvent>[0])).toBe(true)

    const rumor = nip59.unwrapEvent(wrap as Parameters<typeof nip59.unwrapEvent>[0], server)
    expect(rumor.kind).toBe(PUSH_TRIGGER_KIND)
    expect(parsePushTrigger(rumor.content)).toEqual({ target: t, text: 'c2VhbGVk' })
    expect(() => nip59.unwrapEvent(wrap as Parameters<typeof nip59.unwrapEvent>[0], generateSecretKey())).toThrow()
  })

  test('shows the server nothing about the sender: each one is made by new keys', () => {
    const t = target()
    const a = createPushTriggerWrap(serverPub, { target: t }, NOW)
    const b = createPushTriggerWrap(serverPub, { target: t }, NOW)
    const open = (w: typeof a) => nip59.unwrapEvent(w as Parameters<typeof nip59.unwrapEvent>[0], server)

    expect(a.pubkey).not.toBe(b.pubkey)
    expect(open(a).pubkey).not.toBe(open(b).pubkey)
    expect(open(a).pubkey).not.toBe(a.pubkey)
  })

  test('refuses a key that is not one', () => {
    expect(() => createPushTriggerWrap('nope', { target: target() }, NOW)).toThrow(TypeError)
    expect(() => createPushTriggerWrap('A'.repeat(64), { target: target() }, NOW)).toThrow(TypeError)
  })
})
