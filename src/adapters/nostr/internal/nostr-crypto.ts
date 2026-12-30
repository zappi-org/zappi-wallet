/**
 * nostr-crypto — nostr-tools 래핑 (순수 로컬 연산)
 *
 * nostr-tools를 직접 import하는 유일한 파일.
 * 바깥에서는 이 함수들의 시그니처만 알고 nostr-tools 존재를 모름.
 */

import { finalizeEvent, verifyEvent, getPublicKey, generateSecretKey } from 'nostr-tools'
import { nip19, nip59 } from 'nostr-tools'
import * as nip44 from 'nostr-tools/nip44'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import type { NostrEvent, UnsignedNostrEvent } from '@/core/domain/nostr'

// ─── Event signing / verification ───

export function signEvent(event: UnsignedNostrEvent, privateKeyHex: string): NostrEvent {
  const privateKey = hexToBytes(privateKeyHex)
  const unsigned = {
    kind: event.kind,
    content: event.content,
    tags: event.tags,
    created_at: event.created_at,
  }
  return finalizeEvent(unsigned, privateKey) as unknown as NostrEvent
}

export function verifyEventSignature(event: NostrEvent): boolean {
  return verifyEvent(event as Parameters<typeof verifyEvent>[0])
}

// ─── Key derivation ───

export function derivePublicKey(privateKeyHex: string): string {
  const privateKey = hexToBytes(privateKeyHex)
  return getPublicKey(privateKey)
}

/** A new random private key, as hex. */
export function generatePrivateKeyHex(): string {
  return bytesToHex(generateSecretKey())
}

// ─── NIP-19 encoding/decoding ───

export function npubEncode(pubkeyHex: string): string {
  return nip19.npubEncode(pubkeyHex)
}

// npubDecode/nprofileDecode removed — use core/domain/nostr-address versions

export function nprofileEncode(pubkey: string, relays?: string[]): string {
  return nip19.nprofileEncode({ pubkey, relays })
}

// ─── NIP-44 encryption/decryption ───

export function getConversationKey(privateKeyHex: string, publicKeyHex: string): Uint8Array {
  const privateKey = hexToBytes(privateKeyHex)
  return nip44.v2.utils.getConversationKey(privateKey, publicKeyHex)
}

export function encrypt(plaintext: string, conversationKey: Uint8Array): string {
  return nip44.v2.encrypt(plaintext, conversationKey)
}

export function decrypt(payload: string, conversationKey: Uint8Array): string {
  return nip44.v2.decrypt(payload, conversationKey)
}

// ─── NIP-19 pubkey helpers ───

export function normalizePubkey(input: string): string | null {
  const trimmed = input.trim()

  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return trimmed.toLowerCase()
  }

  if (trimmed.startsWith('npub1') || trimmed.startsWith('nprofile1')) {
    try {
      const decoded = nip19.decode(trimmed)
      if (decoded.type === 'npub') return decoded.data
      if (decoded.type === 'nprofile') return decoded.data.pubkey
    } catch {
      return null
    }
  }

  return null
}

export function extractRelaysFromNprofile(input: string): string[] {
  const trimmed = input.trim()
  if (!trimmed.startsWith('nprofile1')) return []

  try {
    const decoded = nip19.decode(trimmed)
    if (decoded.type === 'nprofile' && decoded.data.relays) {
      return decoded.data.relays
    }
  } catch {
    // ignore
  }

  return []
}

// ─── NIP-59 gift wrap ───

/** NIP-17 private direct message — the rumor kind for plain DMs and for ecash tokens. */
export const DM_RUMOR_KIND = 14

/** `kind` is the rumor kind (inside the encrypted layers); relays only ever see 1059. */
export function wrapEvent(
  senderPrivkeyHex: string,
  recipientPubkeyHex: string,
  content: string,
  kind: number = DM_RUMOR_KIND,
): NostrEvent {
  const sk = hexToBytes(senderPrivkeyHex)
  return nip59.wrapEvent(
    { kind, content, tags: [['p', recipientPubkeyHex]], created_at: Math.ceil(Date.now() / 1000) },
    sk,
    recipientPubkeyHex,
  ) as unknown as NostrEvent
}

const SEAL_KIND = 13

/**
 * Unwraps a gift wrap and returns an authenticated sender.
 *
 * nostr-tools' unwrapEvent only double-decrypts: it never checks the seal's
 * signature, and the rumor inside is unsigned and may claim any author. The
 * seal's signer is the only provable identity, so the rumor must match it —
 * callers treat the sender as authenticated.
 */
export function unwrapEvent(
  event: NostrEvent,
  recipientPrivkeyHex: string,
): { content: string; sender: string; kind: number; createdAt: number } {
  const seal = JSON.parse(
    decrypt(event.content, getConversationKey(recipientPrivkeyHex, event.pubkey)),
  ) as NostrEvent

  if (seal.kind !== SEAL_KIND) {
    throw new Error('Gift wrap does not contain a seal')
  }
  if (!verifyEventSignature(seal)) {
    throw new Error('Gift wrap seal has an invalid signature')
  }

  const rumor = JSON.parse(
    decrypt(seal.content, getConversationKey(recipientPrivkeyHex, seal.pubkey)),
  ) as NostrEvent

  if (!rumor.pubkey || rumor.pubkey !== seal.pubkey) {
    throw new Error('Gift wrap rumor author does not match the seal signer')
  }
  // The rumor is plain JSON from the sender: handlers branch on kind, so it must really be a number.
  if (typeof rumor.kind !== 'number') {
    throw new Error('Gift wrap rumor has an invalid kind')
  }

  // The rumor is plain JSON from the sender: handlers parse the content, so it must be a string.
  if (typeof rumor.content !== 'string') {
    throw new Error('Gift wrap rumor has an invalid content')
  }
  if (typeof rumor.created_at !== 'number') {
    throw new Error('Gift wrap rumor has an invalid created_at')
  }

  return {
    content: rumor.content,
    sender: rumor.pubkey,
    kind: rumor.kind,
    createdAt: rumor.created_at * 1000,
  }
}
