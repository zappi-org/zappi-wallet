import { describe, expect, it } from 'vitest'
import { newNotifyKeyPair, notifyKeyPairOf } from '@/adapters/nostr/internal/notify-key'
import { derivePublicKey } from '@/adapters/nostr/internal/nostr-crypto'

describe('notify key pairs', () => {
  it('gives the public half of the secret it is given', () => {
    const secret = '0'.repeat(63) + '5'
    expect(notifyKeyPairOf(secret)).toEqual({ privateKeyHex: secret, publicKeyHex: derivePublicKey(secret) })
  })

  it('makes a new, valid key each time, not one made from anything the wallet holds', () => {
    const [a, b] = [newNotifyKeyPair(), newNotifyKeyPair()]

    expect(a.privateKeyHex).toMatch(/^[0-9a-f]{64}$/)
    expect(a.publicKeyHex).toBe(derivePublicKey(a.privateKeyHex))
    expect(a.privateKeyHex).not.toBe(b.privateKeyHex)
  })
})
