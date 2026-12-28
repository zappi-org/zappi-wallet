/**
 * Contact storage — v26→v27 migration and the address lookup index.
 *
 * Pinned contract:
 * - an old row (one address + addressType) becomes one contact with one address, never merged with another
 * - the address kind is read from the value, because the old addressType mislabelled some (bolt12 as 'lightning')
 * - an old row with no address becomes a contact with no addresses and nothing is lost
 * - a contact can be found by any of its addresses
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Dexie from 'dexie'
import { resetDatabase } from '@/adapters/storage/dexie/schema'
import { DexieContactRepository } from '@/adapters/storage/dexie/dexie-contact.repository'
import { migrateLegacyContactRow } from '@/adapters/storage/dexie/contact-record'
import { DATABASE } from '@/core/constants'

async function seedV26Contacts(rows: Record<string, unknown>[]): Promise<void> {
  const old = new Dexie(DATABASE.NAME)
  old.version(26).stores({ contacts: 'id, name, address, addressType, createdAt' })
  await old.open()
  await old.table('contacts').bulkPut(rows)
  old.close()
}

describe('contacts v26→v27 migration', () => {
  beforeEach(async () => {
    await resetDatabase()
  })
  afterEach(async () => {
    await resetDatabase()
  })

  it('turns each old row into one contact with one address, classified by its value', async () => {
    await seedV26Contacts([
      { id: 'a', name: 'Alice', address: 'alice@domain.test', addressType: 'lightning', createdAt: 1, updatedAt: 2 },
      { id: 'b', name: 'Bob', address: 'npub1bob', addressType: 'npub', createdAt: 1, updatedAt: 2 },
      { id: 'c', name: 'Carol', address: 'lno1offer', addressType: 'custom', createdAt: 1, updatedAt: 2 },
      { id: 'd', name: 'Dan', address: 'something-else', addressType: 'custom', createdAt: 1, updatedAt: 2 },
    ])

    const repo = new DexieContactRepository()
    const all = await repo.list()

    expect(all.map((c) => [c.name, c.addresses.map((a) => [a.value, a.type])])).toEqual([
      ['Alice', [['alice@domain.test', 'nip05']]],
      ['Bob', [['npub1bob', 'npub']]],
      ['Carol', [['lno1offer', 'bolt12']]],
      ['Dan', [['something-else', 'custom']]],
    ])
    expect(all.find((c) => c.name === 'Alice')).toMatchObject({ id: 'a', createdAt: 1, updatedAt: 2 })
    expect(new Set(all.flatMap((c) => c.addresses.map((a) => a.id))).size).toBe(4)
    // the new index must be filled for migrated rows too
    expect((await repo.findByAddress('npub1bob'))?.id).toBe('b')
    expect((await repo.findByAddress('lno1offer'))?.id).toBe('c')
  })

  it('keeps an old row that had no address', async () => {
    await seedV26Contacts([{ id: 'e', name: 'Empty', createdAt: 1, updatedAt: 1 }])

    expect(await new DexieContactRepository().getById('e')).toMatchObject({ name: 'Empty', addresses: [] })
  })

  it('leaves a row that already has addresses as it is', () => {
    const row: Record<string, unknown> = {
      id: 'f', name: 'Fay',
      addresses: [{ id: 'x1', value: 'fay@d.test', type: 'nip05' }, { id: 'x2', value: 'npub1fay', type: 'npub' }],
    }

    migrateLegacyContactRow(row)

    expect((row.addresses as { id: string }[]).map((a) => a.id)).toEqual(['x1', 'x2'])
    expect(row.addressValues).toEqual(['fay@d.test', 'npub1fay'])
  })
})

describe('DexieContactRepository', () => {
  beforeEach(async () => {
    await resetDatabase()
  })
  afterEach(async () => {
    await resetDatabase()
  })

  it('finds a contact by any of its addresses', async () => {
    const repo = new DexieContactRepository()
    await repo.save({
      id: 'g', name: 'Gus', createdAt: 1, updatedAt: 1,
      addresses: [{ id: '1', value: 'gus@d.test', type: 'nip05' }, { id: '2', value: 'npub1gus', type: 'npub' }],
    })

    expect((await repo.findByAddress('npub1gus'))?.id).toBe('g')
    expect((await repo.findByAddress('gus@d.test'))?.id).toBe('g')
    expect(await repo.findByAddress('npub1nobody')).toBeNull()
  })

  it('keeps every address when a contact is updated', async () => {
    const repo = new DexieContactRepository()
    await repo.save({
      id: 'h', name: 'Hal', createdAt: 1, updatedAt: 1,
      addresses: [{ id: '1', value: 'hal@d.test', type: 'nip05' }, { id: '2', value: 'lno1hal', type: 'bolt12' }],
    })

    await repo.update('h', { name: 'Hal 2' })

    expect((await repo.getById('h'))?.addresses).toHaveLength(2)
  })
})
