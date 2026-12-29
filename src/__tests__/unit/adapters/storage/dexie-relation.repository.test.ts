import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Dexie from 'dexie'
import { getDatabase, resetDatabase } from '@/adapters/storage/dexie/schema'
import { DexieRelationRepository } from '@/adapters/storage/dexie/dexie-relation.repository'
import { DexieContactRepository } from '@/adapters/storage/dexie/dexie-contact.repository'
import { emptyRelation, type Relation } from '@/core/domain/relation'
import { DATABASE } from '@/core/constants'

const rel = (n: string, state: Relation['state'], extra: Partial<Relation> = {}): Relation => ({
  ...emptyRelation(n.repeat(64)), state, version: 1, changeId: 'id', ...extra,
})

describe('DexieRelationRepository', () => {
  beforeEach(async () => {
    await resetDatabase()
  })
  afterEach(async () => {
    await resetDatabase()
  })

  it('saves what a change returns, replacing by pubkey, and reads it back', async () => {
    const repo = new DexieRelationRepository()
    await repo.update('a'.repeat(64), () => ({ save: rel('a', 'incoming', { receivedAt: 5 }), result: null }))
    await repo.update('a'.repeat(64), () => ({ save: rel('a', 'friend', { version: 2 }), result: null }))

    expect(await repo.get('a'.repeat(64))).toMatchObject({ state: 'friend', version: 2 })
    expect(await repo.get('b'.repeat(64))).toBeNull()
    expect(await repo.list()).toHaveLength(1)
  })

  it('gives the change what is stored, and saves nothing when it returns no save', async () => {
    const repo = new DexieRelationRepository()
    await repo.update('a'.repeat(64), () => ({ save: rel('a', 'friend'), result: null }))

    const seen = await repo.update('a'.repeat(64), (current) => ({ result: current?.state }))
    const missing = await repo.update('b'.repeat(64), (current) => ({ result: current }))

    expect(seen).toBe('friend')
    expect(missing).toBeNull()
    expect(await repo.list()).toHaveLength(1)
  })

  it('does not lose a change when many run together', async () => {
    const repo = new DexieRelationRepository()
    const pub = 'a'.repeat(64)

    await Promise.all(
      Array.from({ length: 25 }, () =>
        repo.update(pub, (current) => ({
          save: { ...(current ?? rel('a', 'none', { version: 0 })), version: (current?.version ?? 0) + 1 },
          result: null,
        })),
      ),
    )

    expect((await repo.get(pub))?.version).toBe(25)
  })

  it('lists by state', async () => {
    const repo = new DexieRelationRepository()
    for (const [n, state] of [['a', 'incoming'], ['b', 'friend'], ['c', 'incoming']] as const) {
      await repo.update(n.repeat(64), () => ({ save: rel(n, state), result: null }))
    }

    expect((await repo.listByState('incoming')).map((r) => r.pubkey[0]).sort()).toEqual(['a', 'c'])
    expect(await repo.listByState('blocked')).toEqual([])
  })
})

describe('v27 → v28 upgrade', () => {
  beforeEach(async () => {
    await resetDatabase()
  })
  afterEach(async () => {
    await resetDatabase()
  })

  it('keeps migrated contacts, gives them a version, and adds the relations table', async () => {
    const old = new Dexie(DATABASE.NAME)
    old.version(27).stores({ contacts: 'id, name, *addressValues, createdAt' })
    await old.open()
    await old.table('contacts').put({
      id: 'c1', name: 'Ann', createdAt: 1, updatedAt: 1,
      addresses: [{ id: 'x1', value: 'ann@d.test', type: 'nip05' }], addressValues: ['ann@d.test'],
    })
    old.close()

    // the contact is as it was, now with a version and a change id
    expect(await new DexieContactRepository().getById('c1')).toEqual({
      id: 'c1', name: 'Ann', createdAt: 1, updatedAt: 1,
      addresses: [{ id: 'x1', value: 'ann@d.test', type: 'nip05' }],
      version: 1, changeId: expect.stringMatching(/^[0-9a-f]{32}$/),
    })
    expect((await new DexieContactRepository().findByAddress('ann@d.test'))?.id).toBe('c1')
    expect(getDatabase().tables.map((t) => t.name)).toContain('relations')
    expect(await new DexieRelationRepository().list()).toEqual([])
  })
})
