import { describe, expect, it } from 'vitest'
import { deriveInboxKeyPair } from '@/adapters/nostr/internal/inbox-key'
import { deriveMintBackupKeyPair } from '@/adapters/nostr/internal/mint-backup-key'
import { deriveSeedKeyPair } from '@/adapters/nostr/internal/seed-key'
import { derivePublicKey } from '@/adapters/nostr/internal/nostr-crypto'

const SEED = new Uint8Array(64).map((_, i) => i + 1)
const OTHER_SEED = new Uint8Array(64).map((_, i) => 255 - i)

describe('deriveInboxKeyPair', () => {
  it('gives the same key for the same seed and number, so a restored wallet listens where its friends write', () => {
    expect(deriveInboxKeyPair(SEED, 0)).toEqual(deriveInboxKeyPair(SEED, 0))
    expect(deriveInboxKeyPair(SEED, 7)).toEqual(deriveInboxKeyPair(SEED, 7))
  })

  it('gives an unrelated key for each number', () => {
    const keys = [0, 1, 2, 10, 11].map((n) => deriveInboxKeyPair(SEED, n).publicKeyHex)

    expect(new Set(keys).size).toBe(keys.length)
  })

  it('gives another seed another key', () => {
    expect(deriveInboxKeyPair(SEED, 0).publicKeyHex).not.toBe(deriveInboxKeyPair(OTHER_SEED, 0).publicKeyHex)
  })

  it('is not one of the wallet’s other seed keys', () => {
    const inbox = deriveInboxKeyPair(SEED, 0).publicKeyHex

    expect(inbox).not.toBe(deriveMintBackupKeyPair(SEED).publicKeyHex)
    expect(inbox).not.toBe(deriveSeedKeyPair(SEED, 'zappi-contacts-backup-v1').publicKeyHex)
  })

  it('gives a 64-hex public key that belongs to its secret', () => {
    const key = deriveInboxKeyPair(SEED, 3)

    expect(key.publicKeyHex).toMatch(/^[0-9a-f]{64}$/)
    expect(key.privateKeyHex).toMatch(/^[0-9a-f]{64}$/)
    expect(derivePublicKey(key.privateKeyHex)).toBe(key.publicKeyHex)
  })
})
