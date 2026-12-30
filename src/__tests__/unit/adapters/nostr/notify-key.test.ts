import { describe, expect, it } from 'vitest'
import { deriveInboxKeyPair } from '@/adapters/nostr/internal/inbox-key'
import { deriveNotifyKeyPair } from '@/adapters/nostr/internal/notify-key'
import { derivePublicKey } from '@/adapters/nostr/internal/nostr-crypto'

const SEED = new Uint8Array(64).map((_, i) => i + 1)
const OTHER_SEED = new Uint8Array(64).map((_, i) => 255 - i)

describe('deriveNotifyKeyPair', () => {
  it('gives the same key for the same seed and number, so a restored wallet can read what friends send', () => {
    expect(deriveNotifyKeyPair(SEED, 3)).toEqual(deriveNotifyKeyPair(SEED, 3))
    expect(derivePublicKey(deriveNotifyKeyPair(SEED, 3).privateKeyHex)).toBe(deriveNotifyKeyPair(SEED, 3).publicKeyHex)
  })

  it('gives an unrelated key for each number and for each seed', () => {
    const keys = [0, 1, 2, 10].map((n) => deriveNotifyKeyPair(SEED, n).publicKeyHex)
    expect(new Set(keys).size).toBe(keys.length)
    expect(deriveNotifyKeyPair(SEED, 0).publicKeyHex).not.toBe(deriveNotifyKeyPair(OTHER_SEED, 0).publicKeyHex)
  })

  it('is never the receive key, which opens what can carry a token', () => {
    for (const n of [0, 1, 5]) {
      const notify = deriveNotifyKeyPair(SEED, n)
      const inbox = deriveInboxKeyPair(SEED, n)
      expect(notify.publicKeyHex).not.toBe(inbox.publicKeyHex)
      expect(notify.privateKeyHex).not.toBe(inbox.privateKeyHex)
    }
  })
})
