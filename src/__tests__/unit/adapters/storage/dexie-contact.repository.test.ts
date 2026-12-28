/**
 * Contact storage — v26→v27 migration and the address lookup index.
 *
 * Pinned contract:
 * - an old row (one address + addressType) becomes one contact with one address, never merged with another
 * - the address kind is read from the value, because the old addressType mislabelled some (bolt12 as 'lightning')
 * - an old row with no address becomes a contact with no addresses and nothing is lost
 * - a contact can be found by any of its addresses
 * - a migrated row gets a version and a change id; a deleted contact leaves only a mark no read returns
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Dexie from 'dexie'
import { resetDatabase } from '@/adapters/storage/dexie/schema'
import { DexieContactRepository } from '@/adapters/storage/dexie/dexie-contact.repository'
import { ContactService } from '@/core/services/contact.service'
import { getDatabase } from '@/adapters/storage/dexie/schema'
import { LEGACY_CHANGE_ID, migrateLegacyContactRow } from '@/adapters/storage/dexie/contact-record'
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

  it('gives every contact the same change id, so two devices upgrading one contact agree', () => {
    const a: Record<string, unknown> = { id: 'same', name: 'A', addresses: [] }
    const b: Record<string, unknown> = { id: 'same', name: 'A', addresses: [] }

    migrateLegacyContactRow(a)
    migrateLegacyContactRow(b)

    expect(a.changeId).toBe(LEGACY_CHANGE_ID)
    expect(b.changeId).toBe(LEGACY_CHANGE_ID)
  })

  it('passes a deleted mark through unchanged when the upgrade runs again', () => {
    const mark: Record<string, unknown> = {
      id: 'm', name: '', addresses: [], addressValues: [], createdAt: 1, updatedAt: 1,
      version: 5, changeId: 'abc', deleted: true,
    }
    const before = JSON.parse(JSON.stringify(mark))

    migrateLegacyContactRow(mark)

    expect(mark).toEqual(before)
  })

  it('gives a row without a version version 1 and a change id, and leaves one that has them', () => {
    const fresh: Record<string, unknown> = { id: 'i', name: 'Ivy', addresses: [] }
    const counted: Record<string, unknown> = { id: 'j', name: 'Jo', addresses: [], version: 7, changeId: 'keep' }

    migrateLegacyContactRow(fresh)
    migrateLegacyContactRow(counted)

    expect(fresh).toMatchObject({ version: 1, changeId: LEGACY_CHANGE_ID })
    expect(counted).toMatchObject({ version: 7, changeId: 'keep' })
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
      id: 'g', name: 'Gus', createdAt: 1, updatedAt: 1, version: 1, changeId: 'x',
      addresses: [{ id: '1', value: 'gus@d.test', type: 'nip05' }, { id: '2', value: 'npub1gus', type: 'npub' }],
    })

    expect((await repo.findByAddress('npub1gus'))?.id).toBe('g')
    expect((await repo.findByAddress('gus@d.test'))?.id).toBe('g')
    expect(await repo.findByAddress('npub1nobody')).toBeNull()
  })

  it('keeps every address when a contact is updated', async () => {
    const repo = new DexieContactRepository()
    await repo.save({
      id: 'h', name: 'Hal', createdAt: 1, updatedAt: 1, version: 1, changeId: 'x',
      addresses: [{ id: '1', value: 'hal@d.test', type: 'nip05' }, { id: '2', value: 'lno1hal', type: 'bolt12' }],
    })

    await repo.update('h', (c) => ({ ...c, name: 'Hal 2' }))

    expect((await repo.getById('h'))?.addresses).toHaveLength(2)
  })

  describe('delete', () => {
    const save = (repo: DexieContactRepository) =>
      repo.save({
        id: 'k', name: 'Kim', createdAt: 1, updatedAt: 1, version: 2, changeId: 'a',
        addresses: [{ id: '1', value: 'kim@d.test', type: 'nip05' }],
      })

    it('hides the contact from every read', async () => {
      const repo = new DexieContactRepository()
      await save(repo)

      await repo.delete('k', () => ({ version: 3, changeId: 'b' }))

      expect(await repo.getById('k')).toBeNull()
      expect(await repo.list()).toEqual([])
      expect(await repo.findByAddress('kim@d.test')).toBeNull()
    })

    it('keeps only a mark: no name, no addresses, the new version and change id', async () => {
      const repo = new DexieContactRepository()
      await save(repo)

      await repo.delete('k', () => ({ version: 3, changeId: 'b' }))

      expect(await getDatabase().contacts.get('k')).toEqual({
        id: 'k', name: '', addresses: [], addressValues: [], createdAt: 1, updatedAt: 1,
        version: 3, changeId: 'b', deleted: true,
      })
    })

    it('cannot be changed or deleted again once deleted', async () => {
      const repo = new DexieContactRepository()
      await save(repo)
      await repo.delete('k', () => ({ version: 3, changeId: 'b' }))

      await repo.update('k', (c) => ({ ...c, name: 'Back', version: 4 }))
      await repo.delete('k', () => ({ version: 9, changeId: 'z' }))

      expect(await repo.getById('k')).toBeNull()
      expect(await getDatabase().contacts.get('k')).toMatchObject({ version: 3, changeId: 'b', deleted: true })
    })

    it('lets a new contact take over the address of a deleted one', async () => {
      const repo = new DexieContactRepository()
      await save(repo)
      await repo.delete('k', () => ({ version: 3, changeId: 'b' }))

      await repo.save({
        id: 'k2', name: 'Kim again', createdAt: 5, updatedAt: 5, version: 1, changeId: 'c',
        addresses: [{ id: '9', value: 'kim@d.test', type: 'nip05' }],
      })

      expect((await repo.findByAddress('kim@d.test'))?.id).toBe('k2')
      expect((await repo.list()).map((c) => c.id)).toEqual(['k2'])
    })

    it('does nothing for an id it does not have', async () => {
      await new DexieContactRepository().delete('nobody', () => ({ version: 1, changeId: 'a' }))

      expect(await getDatabase().contacts.count()).toBe(0)
    })
  })

  describe('changes made together', () => {
    it('counts every one of 20 edits made at once', async () => {
      const service = new ContactService(new DexieContactRepository())
      const { id } = await service.create({ name: 'Zed', addresses: [] })

      await Promise.all(Array.from({ length: 20 }, (_, i) => service.update(id, { name: `Zed ${i}` })))

      expect((await service.getById(id))?.version).toBe(21)
    })

    it('stays deleted when an edit and a delete are made at once', async () => {
      const service = new ContactService(new DexieContactRepository())
      const { id } = await service.create({ name: 'Yan', addresses: [] })

      await Promise.all([service.update(id, { name: 'Yan 2' }), service.delete(id)])

      expect(await service.getById(id)).toBeNull()
      expect(await getDatabase().contacts.get(id)).toMatchObject({ deleted: true, name: '' })
    })
  })

  it('listAll returns live contacts and the marks of deleted ones, but list() hides the marks', async () => {
    const repo = new DexieContactRepository()
    const base = { createdAt: 1, updatedAt: 1, addresses: [] }
    const live = { ...base, id: 'keep', name: 'Keep', version: 1, changeId: 'x' }
    await repo.save(live)
    await repo.save({ ...base, id: 'gone', name: 'Gone', version: 1, changeId: 'y' })
    await repo.delete('gone', (c) => ({ version: c.version + 1, changeId: 'z' }))

    const all = await repo.listAll()

    expect(all).toHaveLength(2)
    expect(all).toContainEqual({ id: 'gone', version: 2, changeId: 'z', deleted: true })
    expect(all.find((c) => c.id === 'keep')).toMatchObject({ name: live.name })
    expect((await repo.list()).map((c) => c.id)).toEqual(['keep'])
  })

  it('saveAll writes contacts and deletion marks as given, without touching their version', async () => {
    const repo = new DexieContactRepository()
    await repo.save({ id: 'old', name: 'Old', addresses: [], createdAt: 1, updatedAt: 1, version: 1, changeId: 'a' })

    await repo.saveAll([
      { id: 'old', version: 4, changeId: 'z', deleted: true },
      { id: 'fresh', name: 'Fresh', addresses: [{ id: '1', value: 'npub1f', type: 'npub' }], createdAt: 2, updatedAt: 3, version: 7, changeId: 'q' },
    ])

    expect(await repo.getById('old')).toBeNull()
    expect(await getDatabase().contacts.get('old')).toMatchObject({ deleted: true, version: 4, changeId: 'z', name: '' })
    expect(await repo.getById('fresh')).toMatchObject({ version: 7, changeId: 'q', name: 'Fresh' })
    expect((await repo.findByAddress('npub1f'))?.id).toBe('fresh')
  })
})
