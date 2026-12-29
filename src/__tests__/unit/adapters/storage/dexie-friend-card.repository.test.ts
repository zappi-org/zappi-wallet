import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { resetDatabase } from '@/adapters/storage/dexie/schema'
import { DexieFriendCardRepository } from '@/adapters/storage/dexie/dexie-friend-card.repository'
import type { ContactCard } from '@/core/domain/contact-card'

const A = 'a'.repeat(64)
const card = (seq: number): ContactCard => ({
  version: 1, seq, expiresAt: seq + 1000, mints: ['https://mint.example'], relays: ['wss://r.example'],
})

describe('DexieFriendCardRepository', () => {
  beforeEach(async () => { await resetDatabase() })
  afterEach(async () => { await resetDatabase() })

  it('saves a first card and reads it back with when it arrived', async () => {
    const repo = new DexieFriendCardRepository()

    expect(await repo.saveIfNewer(A, card(10), 99)).toBe(true)

    expect(await repo.get(A)).toEqual({ pubkey: A, card: card(10), receivedAt: 99 })
    expect(await repo.get('b'.repeat(64))).toBeNull()
  })

  it('keeps the card with the higher seq, whichever order they arrive in', async () => {
    const repo = new DexieFriendCardRepository()
    await repo.saveIfNewer(A, card(10), 1)

    expect(await repo.saveIfNewer(A, card(5), 2)).toBe(false)
    expect(await repo.saveIfNewer(A, card(10), 3)).toBe(false)
    expect((await repo.get(A))?.card.seq).toBe(10)

    expect(await repo.saveIfNewer(A, card(11), 4)).toBe(true)
    expect(await repo.get(A)).toMatchObject({ card: { seq: 11 }, receivedAt: 4 })
  })

  it('ends with the higher card when two arrive together (atomicity itself is not proven here)', async () => {
    const repo = new DexieFriendCardRepository()

    const saved = await Promise.all([repo.saveIfNewer(A, card(7), 1), repo.saveIfNewer(A, card(9), 1)])

    expect((await repo.get(A))?.card.seq).toBe(9)
    expect(saved).toHaveLength(2)
  })
})
