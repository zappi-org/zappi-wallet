import { describe, expect, test } from 'bun:test'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import {
  MAX_ENDPOINT_BYTES,
  PUSH_TARGET_BYTES,
  openPushTarget,
  pushServerPubkey,
  sealPushTarget,
} from '../src/push-target.ts'
import type { PushMaterial } from '../src/protocol.ts'

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const serverSecret = secp256k1.utils.randomSecretKey()
const serverPub = pushServerPubkey(serverSecret)
const push = (endpoint = 'https://fcm.googleapis.com/fcm/send/' + 'a'.repeat(140)): PushMaterial => ({
  endpoint,
  keys: { p256dh: b64url(crypto.getRandomValues(new Uint8Array(65))), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) },
})
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const encode = (b: Uint8Array) => btoa(String.fromCharCode(...b))

describe('push target', () => {
  test('the server opens what the app sealed', () => {
    const p = push()
    expect(openPushTarget(serverSecret, sealPushTarget(serverPub, p))).toEqual(p)
  })

  test('every target is the same size, whatever the endpoint length', () => {
    for (const endpoint of ['https://a.example/x', 'https://web.push.apple.com/' + 'Q'.repeat(150), 'https://x/' + 'e'.repeat(MAX_ENDPOINT_BYTES - 10)]) {
      expect(decode(sealPushTarget(serverPub, push(endpoint))).length).toBe(PUSH_TARGET_BYTES)
    }
  })

  test('the same subscription seals to different bytes each time', () => {
    const p = push()
    expect(sealPushTarget(serverPub, p)).not.toBe(sealPushTarget(serverPub, p))
  })

  test('another key cannot open it', () => {
    const sealed = sealPushTarget(serverPub, push())
    expect(openPushTarget(secp256k1.utils.randomSecretKey(), sealed)).toBeNull()
  })

  test('a changed byte anywhere fails closed', () => {
    const bytes = decode(sealPushTarget(serverPub, push()))
    for (const i of [0, 31, 32, 43, 44, 500, PUSH_TARGET_BYTES - 1]) {
      const bad = bytes.slice()
      bad[i] = bad[i]! ^ 1
      expect(openPushTarget(serverSecret, encode(bad))).toBeNull()
    }
  })

  test('garbage and wrong lengths give null, never a throw', () => {
    for (const s of ['', 'not base64!!', encode(new Uint8Array(10)), encode(new Uint8Array(PUSH_TARGET_BYTES)), encode(new Uint8Array(PUSH_TARGET_BYTES + 1))]) {
      expect(openPushTarget(serverSecret, s)).toBeNull()
    }
  })

  test('the longest endpoint fits and one byte more does not', () => {
    const fits = push('h' + 'x'.repeat(MAX_ENDPOINT_BYTES - 1))
    expect(openPushTarget(serverSecret, sealPushTarget(serverPub, fits))).toEqual(fits)
    expect(() => sealPushTarget(serverPub, push('h' + 'x'.repeat(MAX_ENDPOINT_BYTES)))).toThrow()
  })

  test('a multi-byte endpoint is counted in bytes', () => {
    const p = push('https://e.example/' + '가'.repeat(100))
    expect(openPushTarget(serverSecret, sealPushTarget(serverPub, p))).toEqual(p)
  })

  test('refuses keys of the wrong size and an empty endpoint', () => {
    const p = push()
    expect(() => sealPushTarget(serverPub, { ...p, keys: { ...p.keys, auth: 'AU' } })).toThrow()
    expect(() => sealPushTarget(serverPub, { ...p, keys: { ...p.keys, p256dh: 'BP' } })).toThrow()
    expect(() => sealPushTarget(serverPub, push(''))).toThrow()
    expect(() => sealPushTarget('abcd', p)).toThrow()
  })
})
