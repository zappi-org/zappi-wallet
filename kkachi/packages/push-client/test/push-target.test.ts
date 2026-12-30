import { describe, expect, test } from 'bun:test'
import { hkdfSync, randomBytes } from 'node:crypto'
import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import {
  MAX_ENDPOINT_BYTES,
  PLATFORM_WEB_PUSH,
  PUSH_TARGET_BYTES,
  TOKEN_PLAINTEXT_BYTES,
  openPushTarget,
  pushServerPubkey,
  sealPushTarget,
} from '../src/push-target.ts'
import type { PushMaterial } from '../src/protocol.ts'

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const encode = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const enc = new TextEncoder()

const point = () => Uint8Array.from([0x04, ...crypto.getRandomValues(new Uint8Array(64))])
const url = (path = 'a'.repeat(140)) => 'https://fcm.googleapis.com/fcm/send/' + path
const push = (endpoint = url()): PushMaterial => ({
  endpoint,
  keys: { p256dh: b64url(point()), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) },
})

/** Secret keys whose public key has an even or an odd Y, found rather than hard-coded. */
function keyWithParity(parity: 'even' | 'odd'): Uint8Array {
  for (let i = 1; i < 200; i++) {
    const secret = new Uint8Array(32)
    secret[31] = i
    if ((secp256k1.getPublicKey(secret, true)[0] === 0x02) === (parity === 'even')) return secret
  }
  throw new Error('no key found')
}

const SALT = 'marmot-push-token-v1'
const INFO = 'marmot-push-token-encryption'

// secp256k1 written out in BigInt, so the ECDH below shares no code with the library under test
// (bun's node:crypto has neither secp256k1 ECDH nor ChaCha20-Poly1305; HKDF comes from node:crypto,
// the AEAD from noble-ciphers, which the code under test also uses).
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn
const G = {
  x: 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  y: 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
}
type Pt = { x: bigint; y: bigint } | null
const mod = (a: bigint) => ((a % P) + P) % P
function inv(a: bigint): bigint {
  let [r0, r1, t0, t1] = [P, mod(a), 0n, 1n]
  while (r1 !== 0n) {
    const q = r0 / r1
    ;[r0, r1] = [r1, r0 - q * r1]
    ;[t0, t1] = [t1, t0 - q * t1]
  }
  return mod(t0)
}
function add(a: Pt, b: Pt): Pt {
  if (!a) return b
  if (!b) return a
  if (a.x === b.x && mod(a.y + b.y) === 0n) return null
  const l = a.x === b.x ? mod(3n * a.x * a.x * inv(2n * a.y)) : mod((b.y - a.y) * inv(b.x - a.x))
  const x = mod(l * l - a.x - b.x)
  return { x, y: mod(l * (a.x - x) - a.y) }
}
function mul(k: bigint, pt: Pt): Pt {
  let r: Pt = null
  for (let q = pt; k > 0n; k >>= 1n, q = add(q, q)) if (k & 1n) r = add(r, q)
  return r
}
const toBig = (b: Uint8Array) => BigInt('0x' + Buffer.from(b).toString('hex'))
const toBytes = (n: bigint) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex')
function modPow(b: bigint, e: bigint): bigint {
  let r = 1n
  for (b = mod(b); e > 0n; e >>= 1n, b = mod(b * b)) if (e & 1n) r = mod(r * b)
  return r
}
/** The point for an x-only key: the one with even Y, as BIP-340 says. */
function lift(x: bigint): Pt {
  let y = modPow(mod(x * x * x + 7n), (P + 1n) / 4n)
  if (y % 2n === 1n) y = P - y
  return { x, y }
}
const ecdhX = (secret: Uint8Array, xOnly: Uint8Array) => toBytes(mul(toBig(secret), lift(toBig(xOnly)))!.x)
const xOnlyPub = (secret: Uint8Array) => toBytes(mul(toBig(secret), G)!.x)

/**
 * The scheme written a second way, with none of the code under test: ECDH,
 * HKDF and ChaCha20-Poly1305 as Marmot's `marmot-push-v1` describes them. It
 * takes the plaintext as bytes so a test can seal a malformed one.
 */
function sealIndependently(plain: Uint8Array, serverPubHex: string, ephemeralSecret: Uint8Array): string {
  const sharedX = ecdhX(ephemeralSecret, Buffer.from(serverPubHex, 'hex'))
  const key = Buffer.from(hkdfSync('sha256', sharedX, SALT, INFO, 32))
  const nonce = randomBytes(12)
  const body = chacha20poly1305(key, nonce).encrypt(plain)
  return Buffer.concat([xOnlyPub(ephemeralSecret), nonce, body]).toString('base64')
}

/**
 * A 1,024-byte plaintext laid out by hand. `endpointLength` makes the endpoint
 * that long (a valid https URL) and puts the keys right after it, as the real
 * layout does, so a length past the maximum leaves a key that runs off the end.
 */
function plaintext(f: { platform?: number; body?: number; endpointLength?: number; endpoint?: Uint8Array; p256dh?: Uint8Array }) {
  const endpoint =
    f.endpoint ?? (f.endpointLength !== undefined ? enc.encode('https://e.example/' + 'x'.repeat(Math.max(0, f.endpointLength - 18))) : enc.encode(url()))
  const p256dh = f.p256dh ?? point()
  const endpointLength = f.endpointLength ?? endpoint.length
  const body = f.body ?? 2 + endpointLength + 65 + 16
  const plain = new Uint8Array(TOKEN_PLAINTEXT_BYTES)
  plain[0] = f.platform ?? PLATFORM_WEB_PUSH
  plain[1] = body >> 8
  plain[2] = body & 0xff
  plain[3] = endpointLength >> 8
  plain[4] = endpointLength & 0xff
  const put = (bytes: Uint8Array, at: number) => bytes.forEach((v, i) => at + i < plain.length && (plain[at + i] = v))
  put(endpoint, 5)
  put(p256dh, 5 + endpoint.length)
  put(new Uint8Array(16).fill(7), 5 + endpoint.length + 65) // auth, cut off if it does not fit
  return plain
}

const serverSecret = secp256k1.utils.randomSecretKey()
const serverPub = pushServerPubkey(serverSecret)

describe('push target', () => {
  test('the server opens what the app sealed', () => {
    const p = push()
    expect(openPushTarget(serverSecret, sealPushTarget(serverPub, p))).toEqual(p)
  })

  test('every target is the same size, whatever the endpoint length', () => {
    for (const endpoint of [
      'https://a.example/x',
      'https://web.push.apple.com/' + 'Q'.repeat(150),
      url('e'.repeat(MAX_ENDPOINT_BYTES - url('').length)),
    ]) {
      expect(decode(sealPushTarget(serverPub, push(endpoint))).length).toBe(PUSH_TARGET_BYTES)
    }
  })

  test('the same subscription seals to a new ephemeral key, nonce and ciphertext each time', () => {
    const p = push()
    const a = decode(sealPushTarget(serverPub, p))
    const b = decode(sealPushTarget(serverPub, p))
    expect(a.slice(0, 32)).not.toEqual(b.slice(0, 32))
    expect(a.slice(32, 44)).not.toEqual(b.slice(32, 44))
    expect(a.slice(44, 100)).not.toEqual(b.slice(44, 100))
  })

  test('another key cannot open it', () => {
    expect(openPushTarget(secp256k1.utils.randomSecretKey(), sealPushTarget(serverPub, push()))).toBeNull()
  })

  test('changing any one byte fails closed', () => {
    const bytes = decode(sealPushTarget(serverPub, push()))
    for (let i = 0; i < bytes.length; i++) {
      const bad = bytes.slice()
      bad[i] = bad[i]! ^ 1
      expect(openPushTarget(serverSecret, encode(bad))).toBeNull()
    }
  })

  test('garbage and wrong lengths give null, never a throw', () => {
    for (const s of ['', 'not base64!!', encode(new Uint8Array(10)), encode(new Uint8Array(PUSH_TARGET_BYTES)), 'A'.repeat(1_000_000)]) {
      expect(openPushTarget(serverSecret, s)).toBeNull()
    }
    expect(openPushTarget(new Uint8Array(32), sealPushTarget(serverPub, push()))).toBeNull() // an unusable server key
  })

  test('only the exact base64 string opens: no spaces, no stray padding bits', () => {
    const sealed = sealPushTarget(serverPub, push())
    expect(openPushTarget(serverSecret, sealed)).not.toBeNull()
    expect(openPushTarget(serverSecret, ' ' + sealed.slice(1))).toBeNull()
    expect(openPushTarget(serverSecret, sealed.slice(0, 20) + '\n' + sealed.slice(21))).toBeNull()
    // 1,084 bytes leave 2 bits unused in the last base64 character before "=": flipping them must not open it.
    const last = sealed.indexOf('=')
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    const flipped = alphabet[alphabet.indexOf(sealed[last - 1]!) ^ 1]
    expect(openPushTarget(serverSecret, sealed.slice(0, last - 1) + flipped + sealed.slice(last))).toBeNull()
  })

  test('the longest endpoint fits and one byte more does not', () => {
    const base = 'https://e.example/'
    const fits = push(base + 'x'.repeat(MAX_ENDPOINT_BYTES - base.length))
    expect(openPushTarget(serverSecret, sealPushTarget(serverPub, fits))).toEqual(fits)
    expect(() => sealPushTarget(serverPub, push(base + 'x'.repeat(MAX_ENDPOINT_BYTES - base.length + 1)))).toThrow()
  })

  test('a multi-byte endpoint is counted in bytes and comes back unchanged', () => {
    const p = push(url('가'.repeat(100)))
    expect(openPushTarget(serverSecret, sealPushTarget(serverPub, p))).toEqual(p)
  })

  test('refuses what it should not carry', () => {
    const p = push()
    expect(() => sealPushTarget(serverPub, { ...p, keys: { ...p.keys, auth: 'AU' } })).toThrow()
    expect(() => sealPushTarget(serverPub, { ...p, keys: { ...p.keys, p256dh: 'BP' } })).toThrow()
    expect(() => sealPushTarget(serverPub, { ...p, keys: { ...p.keys, p256dh: b64url(new Uint8Array(65)) } })).toThrow() // not 0x04
    expect(() => sealPushTarget('abcd', p)).toThrow()
    for (const endpoint of ['', 'http://push.example/x', 'ftp://x.example/', 'not a url', '﻿https://x.example/', 'https://x.example/\uD800']) {
      expect(() => sealPushTarget(serverPub, push(endpoint))).toThrow()
    }
  })
})

describe('against an independent implementation', () => {
  test('opens a target sealed by node:crypto, whatever the parity of either key', () => {
    for (const server of [keyWithParity('even'), keyWithParity('odd')]) {
      for (const ephemeral of [keyWithParity('even'), keyWithParity('odd')]) {
        const sealed = sealIndependently(plaintext({}), pushServerPubkey(server), ephemeral)
        expect(openPushTarget(server, sealed)?.endpoint).toBe(url())
      }
    }
  })

  test('what the app seals is what node:crypto reads', () => {
    for (const server of [keyWithParity('even'), keyWithParity('odd')]) {
      const bytes = decode(sealPushTarget(pushServerPubkey(server), push()))
      const sharedX = ecdhX(server, bytes.slice(0, 32))
      const key = Buffer.from(hkdfSync('sha256', sharedX, SALT, INFO, 32))
      const plain = chacha20poly1305(key, bytes.slice(32, 44)).decrypt(bytes.slice(44))
      expect(plain.length).toBe(TOKEN_PLAINTEXT_BYTES)
      expect(plain[0]).toBe(PLATFORM_WEB_PUSH)
    }
  })
})

describe('an authentic but malformed plaintext is refused', () => {
  const ephemeral = keyWithParity('even')
  const open = (plain: Uint8Array) => openPushTarget(serverSecret, sealIndependently(plain, serverPub, ephemeral))

  test('the well-formed one opens', () => {
    expect(open(plaintext({}))?.endpoint).toBe(url())
  })

  test.each([
    ['another platform', { platform: 0x01 }],
    ['a body length that does not match', { body: 100 }],
    ['an empty endpoint', { endpoint: new Uint8Array(0), body: 2 + 65 + 16 }],
    ['an endpoint longer than the plaintext', { endpointLength: 1000, body: 1083 }],
    ['keys that start inside the plaintext and run off its end', { endpointLength: MAX_ENDPOINT_BYTES + 1, body: 2 + MAX_ENDPOINT_BYTES + 1 + 65 + 16 }],
    ['an endpoint one byte past the maximum', { endpointLength: MAX_ENDPOINT_BYTES + 1, body: 2 + MAX_ENDPOINT_BYTES + 1 + 65 + 16 }],
    ['an endpoint that is not UTF-8', { endpoint: Uint8Array.from([0xff, 0xfe, 0xfd, 0x68, 0x74, 0x74, 0x70, 0x73]) }],
    ['an endpoint with a byte order mark', { endpoint: enc.encode('﻿https://push.example/x') }],
    ['an http endpoint', { endpoint: enc.encode('http://169.254.169.254/latest/meta-data/') }],
    ['a p256dh that does not start with 0x04', { p256dh: new Uint8Array(65) }],
  ])('%s', (_name, fields) => {
    expect(open(plaintext(fields))).toBeNull()
  })
})
