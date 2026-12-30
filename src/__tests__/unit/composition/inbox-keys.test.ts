import { describe, expect, it } from 'vitest'
import { deriveInboxKeyPair } from '@/adapters/nostr/internal/inbox-key'
import { createInboxKeys } from '@/composition/inbox-keys'

const SEED = new Uint8Array(64).map((_, i) => i + 1)

describe('createInboxKeys', () => {
  it('gives the key of the number it found', () => {
    expect(createInboxKeys({ getSeed: () => SEED, epoch: { get: () => 2 } }).current()).toEqual(deriveInboxKeyPair(SEED, 2))
  })

  it('keeps that key when the number is raised later, so the card and the subscription never name two keys', () => {
    let epoch = 0
    const keys = createInboxKeys({ getSeed: () => SEED, epoch: { get: () => epoch } })

    const first = keys.current()
    epoch = 2

    expect(keys.current()).toEqual(first)
    expect(first).toEqual(deriveInboxKeyPair(SEED, 0))
  })

  it('makes the key once the seed appears, and then keeps it', () => {
    let seed: Uint8Array | null = null
    const keys = createInboxKeys({ getSeed: () => seed, epoch: { get: () => 1 } })

    expect(keys.current()).toBeNull()
    seed = SEED

    expect(keys.current()).toEqual(deriveInboxKeyPair(SEED, 1))
    seed = null
    expect(keys.current()).toEqual(deriveInboxKeyPair(SEED, 1))
  })

  it('gives none while the wallet has no seed', () => {
    expect(createInboxKeys({ getSeed: () => null, epoch: { get: () => 0 } }).current()).toBeNull()
  })
})
