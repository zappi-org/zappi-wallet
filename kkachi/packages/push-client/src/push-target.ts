/**
 * [pure] Push target: a Web Push subscription sealed to the notification
 * server, so it can sit in a public place (a friend's contact card) and only
 * the server can read it.
 *
 * Same construction as Marmot MIP-05 `marmot-push-v1`:
 *
 *   sealed = ephemeral_pubkey[32] || nonce[12] || ChaCha20-Poly1305(TokenPlaintext)[1040]   (1,084 bytes)
 *   key    = HKDF-SHA256(salt "marmot-push-token-v1", ikm = secp256k1 ECDH x, info "marmot-push-token-encryption", 32)
 *
 * Marmot's TokenPlaintext holds a native APNs/FCM token. A PWA has a Web Push
 * subscription instead, so this adds platform byte 0x03:
 *
 *   TokenPlaintext (1,024) = 0x03 || length[2] || endpointLength[2] || endpoint || p256dh[65] || auth[16] || padding
 *
 * The server's Nostr key is the recipient key, so the app only needs to ship
 * that one public key.
 */

import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils.js'
import type { PushMaterial } from './protocol.ts'

export const PUSH_TARGET_BYTES = 1084
export const TOKEN_PLAINTEXT_BYTES = 1024
/** Length of a sealed target as standard base64 with padding. */
const SEALED_CHARS = Math.ceil(PUSH_TARGET_BYTES / 3) * 4
/** Platform byte for a Web Push subscription (Marmot uses 0x01 APNs, 0x02 FCM). */
export const PLATFORM_WEB_PUSH = 0x03

const P256DH_BYTES = 65
const AUTH_BYTES = 16
const NONCE_BYTES = 12
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const HKDF_SALT = encoder.encode('marmot-push-token-v1')
const HKDF_INFO = encoder.encode('marmot-push-token-encryption')

/** Most endpoint bytes a target can carry: 1,021 minus the length field, p256dh and auth. */
export const MAX_ENDPOINT_BYTES = TOKEN_PLAINTEXT_BYTES - 3 - 2 - P256DH_BYTES - AUTH_BYTES

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

/** ECDH x coordinate, HKDF'd. An x-only key means "even Y", so lift it with 0x02. */
function derive(secretKey: Uint8Array, xOnlyPub: Uint8Array): Uint8Array {
  const lifted = new Uint8Array(33)
  lifted[0] = 0x02
  lifted.set(xOnlyPub, 1)
  const sharedX = secp256k1.getSharedSecret(secretKey, lifted, true).slice(1)
  if (sharedX.every((b) => b === 0)) throw new Error('all-zero shared secret')
  return hkdf(sha256, sharedX, HKDF_SALT, HKDF_INFO, 32)
}

/**
 * A push service URL the server may POST to. https only; the server still has
 * to refuse private hosts itself, since anyone can seal a target.
 */
function isPushEndpoint(endpoint: string): boolean {
  // The round trip rejects lone surrogates, which UTF-8 would turn into U+FFFD.
  if (decoder.decode(encoder.encode(endpoint)) !== endpoint) return false
  try {
    return new URL(endpoint).protocol === 'https:'
  } catch {
    return false
  }
}

/** Seal a Web Push subscription to the server. Throws when it cannot fit or is malformed. */
export function sealPushTarget(serverPubkeyHex: string, push: PushMaterial): string {
  const serverPub = hexToBytes(serverPubkeyHex)
  if (serverPub.length !== 32) throw new RangeError('server pubkey must be 32 bytes')
  const endpoint = encoder.encode(push.endpoint)
  const p256dh = fromBase64Url(push.keys.p256dh)
  const auth = fromBase64Url(push.keys.auth)
  if (p256dh.length !== P256DH_BYTES) throw new RangeError('p256dh must be 65 bytes')
  if (auth.length !== AUTH_BYTES) throw new RangeError('auth must be 16 bytes')
  if (p256dh[0] !== 0x04) throw new RangeError('p256dh must be an uncompressed point')
  if (endpoint.length > MAX_ENDPOINT_BYTES) throw new RangeError('endpoint does not fit')
  if (!isPushEndpoint(push.endpoint)) throw new RangeError('endpoint must be an https URL')

  const body = 2 + endpoint.length + P256DH_BYTES + AUTH_BYTES
  const plain = randomBytes(TOKEN_PLAINTEXT_BYTES) // the tail stays random as padding
  plain[0] = PLATFORM_WEB_PUSH
  plain[1] = body >> 8
  plain[2] = body & 0xff
  plain[3] = endpoint.length >> 8
  plain[4] = endpoint.length & 0xff
  plain.set(endpoint, 5)
  plain.set(p256dh, 5 + endpoint.length)
  plain.set(auth, 5 + endpoint.length + P256DH_BYTES)

  const ephemeralSecret = secp256k1.utils.randomSecretKey()
  const ephemeralPub = secp256k1.getPublicKey(ephemeralSecret, true).slice(1)
  const key = derive(ephemeralSecret, serverPub)
  const nonce = randomBytes(NONCE_BYTES)
  const cipher = chacha20poly1305(key, nonce).encrypt(plain)

  const out = new Uint8Array(PUSH_TARGET_BYTES)
  out.set(ephemeralPub, 0)
  out.set(nonce, 32)
  out.set(cipher, 32 + NONCE_BYTES)
  return toBase64(out)
}

/** Open a sealed target with the server's secret key. Null on anything wrong: never throws. */
export function openPushTarget(serverSecretKey: Uint8Array, sealed: string): PushMaterial | null {
  try {
    if (sealed.length !== SEALED_CHARS) return null // before decoding, so a huge input costs nothing
    const bytes = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0))
    if (bytes.length !== PUSH_TARGET_BYTES || toBase64(bytes) !== sealed) return null // one string per target
    const key = derive(serverSecretKey, bytes.slice(0, 32))
    const plain = chacha20poly1305(key, bytes.slice(32, 32 + NONCE_BYTES)).decrypt(bytes.slice(32 + NONCE_BYTES))
    if (plain.length !== TOKEN_PLAINTEXT_BYTES || plain[0] !== PLATFORM_WEB_PUSH) return null
    const body = (plain[1]! << 8) | plain[2]!
    const endpointLength = (plain[3]! << 8) | plain[4]!
    if (endpointLength === 0 || endpointLength > MAX_ENDPOINT_BYTES) return null
    if (body !== 2 + endpointLength + P256DH_BYTES + AUTH_BYTES) return null
    const end = 5 + endpointLength
    const endpoint = decoder.decode(plain.slice(5, end))
    const p256dh = plain.slice(end, end + P256DH_BYTES)
    if (!isPushEndpoint(endpoint) || p256dh[0] !== 0x04) return null
    return {
      endpoint,
      keys: {
        p256dh: toBase64Url(p256dh),
        auth: toBase64Url(plain.slice(end + P256DH_BYTES, end + P256DH_BYTES + AUTH_BYTES)),
      },
    }
  } catch {
    return null
  }
}

/** Hex x-only public key for a server secret key (what the app ships as the server's key). */
export function pushServerPubkey(serverSecretKey: Uint8Array): string {
  return bytesToHex(secp256k1.getPublicKey(serverSecretKey, true).slice(1))
}
