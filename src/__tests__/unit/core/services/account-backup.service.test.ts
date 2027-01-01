import { describe, it, expect, vi } from 'vitest'
import { AccountBackupService } from '@/core/services/account-backup.service'
import { BACKUP_FORMAT_VERSION, parseSnapshot, type BackupSnapshot, type BackupContact, type BackupRelation } from '@/core/domain/backup'
import type { Contact, ContactTombstone } from '@/core/domain/contact'
import type { Relation } from '@/core/domain/relation'
import { Err, Ok, type Result } from '@/core/domain/result'
import type { BackupStore, BackupStoreError } from '@/core/ports/driven/backup-store.port'
import type { ContactRepository } from '@/core/ports/driven/contact.repository.port'
import type { RelationRepository } from '@/core/ports/driven/relation.repository.port'

const PUB = (c: string) => c.repeat(64)

const contact = (id: string, version: number, changeId: string, name = id): Contact => ({
  id, name, version, changeId, addresses: [], createdAt: 1, updatedAt: 1,
})
const mark = (id: string, version: number, changeId: string): ContactTombstone => ({ id, version, changeId, deleted: true })
const relation = (c: string, version: number, changeId: string, extra: Partial<Relation> = {}): Relation => ({
  pubkey: PUB(c), state: 'friend', version, changeId, closedAt: 0, source: 'local', ...extra,
})

function fakeContacts(initial: (Contact | ContactTombstone)[] = []) {
  const rows = new Map(initial.map((c) => [c.id, c]))
  const repo = {
    listAll: vi.fn(async () => [...rows.values()]),
    saveAll: vi.fn(async (items: (Contact | ContactTombstone)[]) => {
      for (const i of items) rows.set(i.id, i)
    }),
  } as unknown as ContactRepository
  return { repo, rows }
}

function fakeRelations(initial: Relation[] = []) {
  const rows = new Map(initial.map((r) => [r.pubkey, r]))
  const repo = {
    list: vi.fn(async () => [...rows.values()]),
    update: vi.fn(async (pubkey: string, change: (c: Relation | null) => { save?: Relation; result: unknown }) => {
      const out = change(rows.get(pubkey) ?? null)
      if (out.save) rows.set(pubkey, out.save)
      return out.result
    }),
  } as unknown as RelationRepository
  return { repo, rows }
}

const remoteSnapshot = (contacts: BackupContact[] = [], relations: BackupRelation[] = []): BackupSnapshot => ({
  format: BACKUP_FORMAT_VERSION, generation: 'remote', createdAt: 5, contacts, relations,
})

function setup(opts: {
  contacts?: (Contact | ContactTombstone)[]
  relations?: Relation[]
  stored?: BackupSnapshot | null
  loadError?: BackupStoreError
  epoch?: number | null
} = {}) {
  const c = fakeContacts(opts.contacts)
  const r = fakeRelations(opts.relations)
  const store = {
    load: vi.fn(async (_from?: { mnemonic: string }): Promise<Result<BackupSnapshot | null, BackupStoreError>> =>
      opts.loadError ? Err(opts.loadError) : Ok(opts.stored ?? null)),
    save: vi.fn(async (): Promise<Result<void, BackupStoreError>> => Ok(undefined)),
  }
  let n = 0
  const emit = vi.fn()
  let epoch = opts.epoch ?? 0
  const inboxEpoch = { get: vi.fn(() => epoch), set: vi.fn((v: number) => { epoch = v }) }
  const service = new AccountBackupService(store as unknown as BackupStore, c.repo, r.repo, {
    eventBus: { emit } as never,
    now: () => 1000,
    newGeneration: () => `gen-${++n}`,
    ...(opts.epoch === null ? {} : { inboxEpoch }),
  })
  return { service, store, contacts: c, relations: r, emit, inboxEpoch }
}

const saved = (store: { save: ReturnType<typeof vi.fn> }, call = 0) => store.save.mock.calls[call][0] as BackupSnapshot

describe('AccountBackupService.backupNow', () => {
  it('saves contacts, deletion marks and relations, with no `source` and a new generation each time', async () => {
    const { service, store } = setup({
      contacts: [contact('a', 2, 'x', 'Alice'), mark('gone', 3, 'y')],
      relations: [relation('1', 4, 'z', { source: 'backup' })],
    })

    await service.backupNow()
    await service.backupNow()

    const first = saved(store)
    expect(first.format).toBe(BACKUP_FORMAT_VERSION)
    expect(first.createdAt).toBe(1000)
    expect(first.contacts).toEqual([
      { id: 'a', version: 2, changeId: 'x', name: 'Alice', addresses: [], createdAt: 1, updatedAt: 1 },
      { id: 'gone', version: 3, changeId: 'y', deleted: true },
    ])
    expect(first.relations).toEqual([{ pubkey: PUB('1'), state: 'friend', version: 4, changeId: 'z', closedAt: 0 }])
    expect(saved(store, 1).generation).not.toBe(first.generation)
  })

  it('never dates the file before an answer it holds, so a fast clock cannot make the backup unreadable', async () => {
    const { service, store } = setup({
      contacts: [contact('a', 1, 'x')],
      relations: [relation('1', 2, 'z', { closedAt: 0, answered: { outcome: 'accepted', at: 5000 } })],
    })

    await service.backupNow()

    expect(saved(store).createdAt).toBe(5000)
  })

  it('saves a contact\'s default address', async () => {
    const withDefault = { ...contact('a', 2, 'x', 'Alice'), addresses: [{ id: 'k', value: 'a@d.test', type: 'nip05' as const }], defaultAddressId: 'k' }
    const { service, store } = setup({ contacts: [withDefault] })

    await service.backupNow()

    expect(saved(store).contacts[0]).toMatchObject({ id: 'a', defaultAddressId: 'k' })
  })

  it('reads the stored backup before its first save, and keeps what is only there', async () => {
    const { service, store } = setup({
      contacts: [contact('mine', 1, 'a')],
      stored: remoteSnapshot([{ ...contact('theirs', 1, 'b') }]),
    })

    expect((await service.backupNow()).ok).toBe(true)

    expect(saved(store).contacts.map((c) => c.id)).toEqual(['mine', 'theirs'])
  })

  it('does not save when the stored backup could not be read, so a fresh install cannot overwrite it', async () => {
    const { service, store } = setup({ loadError: 'unavailable' })

    expect(await service.backupNow()).toEqual({ ok: false, error: 'unavailable' })
    expect(store.save).not.toHaveBeenCalled()
  })

  it('reads the stored backup before every save, so a save keeps what another device added since', async () => {
    const { service, store } = setup({ contacts: [contact('mine', 1, 'a')] })

    await service.backupNow()
    store.load.mockResolvedValueOnce(Ok(remoteSnapshot([contact('theirs', 1, 'b')])))
    await service.backupNow()

    expect(store.load).toHaveBeenCalledTimes(2)
    expect(saved(store, 1).contacts.map((c) => c.id)).toEqual(['mine', 'theirs'])
  })

  it('saves nothing when no backup is stored and nothing is local: an empty read must not replace a real backup', async () => {
    const { service, store } = setup()

    expect(await service.backupNow()).toEqual({ ok: true, value: undefined })

    expect(store.save).not.toHaveBeenCalled()
  })

  it('saves a first contact, or a first relation, when no backup is stored yet', async () => {
    const withContact = setup({ contacts: [contact('mine', 1, 'a')] })
    await withContact.service.backupNow()
    expect(withContact.store.save).toHaveBeenCalledTimes(1)

    const withRelation = setup({
      relations: [{ pubkey: PUB('1'), state: 'blocked', version: 1, changeId: 'z', closedAt: 0, source: 'local' } as Relation],
    })
    await withRelation.service.backupNow()
    expect(withRelation.store.save).toHaveBeenCalledTimes(1)
  })

  it('tries the read again after one that failed', async () => {
    const { service, store } = setup({ contacts: [contact('mine', 1, 'a')] })
    store.load.mockResolvedValueOnce(Err('unavailable'))

    expect((await service.backupNow()).ok).toBe(false)
    expect((await service.backupNow()).ok).toBe(true)
    expect(store.save).toHaveBeenCalledTimes(1)
    expect(store.load).toHaveBeenCalledTimes(2)
  })
})

describe('AccountBackupService.restore', () => {
  it('reports that nothing was stored', async () => {
    const { service, contacts } = setup({ stored: null })

    expect(await service.restore()).toEqual({ ok: true, value: { found: false, contacts: 0, relations: 0 } })
    expect(contacts.repo.saveAll).not.toHaveBeenCalled()
  })

  it('passes a read error through and leaves the stores alone', async () => {
    const { service, contacts, relations } = setup({ loadError: 'unsupported-version' })

    expect(await service.restore()).toEqual({ ok: false, error: 'unsupported-version' })
    expect(contacts.repo.saveAll).not.toHaveBeenCalled()
    expect(relations.repo.update).not.toHaveBeenCalled()
  })

  it('writes what the backup has newer or lacks here, and leaves what this device has newer', async () => {
    const { service, contacts } = setup({
      contacts: [contact('newer-here', 5, 'a', 'here'), contact('older-here', 1, 'a', 'old')],
      stored: remoteSnapshot([
        contact('newer-here', 2, 'a', 'backup'),
        contact('older-here', 3, 'a', 'fresh'),
        contact('only-backup', 1, 'a', 'new'),
      ]),
    })

    const result = await service.restore()

    expect(result).toEqual({ ok: true, value: { found: true, contacts: 2, relations: 0 } })
    expect(contacts.rows.get('newer-here')).toMatchObject({ name: 'here' })
    expect(contacts.rows.get('older-here')).toMatchObject({ name: 'fresh', version: 3 })
    expect(contacts.rows.get('only-backup')).toMatchObject({ name: 'new' })
  })

  it('a deletion in the backup removes the contact, and a deletion here beats an older copy', async () => {
    const { service, contacts } = setup({
      contacts: [contact('a', 1, 'x', 'Alice'), mark('b', 4, 'x')],
      stored: remoteSnapshot([mark('a', 2, 'x'), contact('b', 2, 'x', 'Bob')]),
    })

    await service.restore()

    expect(contacts.rows.get('a')).toEqual(mark('a', 2, 'x'))
    expect(contacts.rows.get('b')).toEqual(mark('b', 4, 'x'))
  })

  it('does not merge two contacts that share an address but have different ids', async () => {
    const withAddress = (id: string): Contact => ({ ...contact(id, 1, 'x'), addresses: [{ id: 'ad', value: 'npub1same', type: 'npub' }] })
    const { service, contacts } = setup({ contacts: [withAddress('mine')], stored: remoteSnapshot([withAddress('theirs')]) })

    await service.restore()

    expect([...contacts.rows.keys()].sort()).toEqual(['mine', 'theirs'])
  })

  it('restores relations marked as coming from the backup, and keeps the later closedAt', async () => {
    const { service, relations } = setup({
      relations: [relation('1', 1, 'a', { state: 'none', closedAt: 900 })],
      stored: remoteSnapshot([], [
        { pubkey: PUB('1'), state: 'friend', version: 3, changeId: 'b', closedAt: 100 },
        { pubkey: PUB('2'), state: 'blocked', version: 1, changeId: 'c', closedAt: 50 },
      ]),
    })

    const result = await service.restore()

    expect(result).toEqual({ ok: true, value: { found: true, contacts: 0, relations: 2 } })
    expect(relations.rows.get(PUB('1'))).toMatchObject({ state: 'friend', version: 3, closedAt: 900, source: 'backup' })
    expect(relations.rows.get(PUB('2'))).toMatchObject({ state: 'blocked', source: 'backup' })
  })

  it('moves closedAt forward even when the backup copy has the same version and change id', async () => {
    const { service, relations } = setup({
      relations: [relation('1', 2, 'same', { closedAt: 0 })],
      stored: remoteSnapshot([], [{ pubkey: PUB('1'), state: 'friend', version: 2, changeId: 'same', closedAt: 500 }]),
    })

    const result = await service.restore()

    expect(result).toEqual({ ok: true, value: { found: true, contacts: 0, relations: 1 } })
    expect(relations.rows.get(PUB('1'))?.closedAt).toBe(500)
  })

  it('leaves a relation changed on this device during the restore', async () => {
    const { service, relations } = setup({
      stored: remoteSnapshot([], [{ pubkey: PUB('1'), state: 'friend', version: 2, changeId: 'b', closedAt: 0 }]),
    })
    // The user acts between the read of the local copy and the write.
    const update = relations.repo.update as ReturnType<typeof vi.fn>
    const real = update.getMockImplementation()! as (p: string, c: never) => unknown
    update.mockImplementationOnce(async (pubkey: string, change: never) => {
      relations.rows.set(pubkey, relation('1', 9, 'mine', { state: 'blocked' }))
      return real(pubkey, change)
    })

    await service.restore()

    expect(relations.rows.get(PUB('1'))).toMatchObject({ state: 'blocked', version: 9, source: 'local' })
  })

  it('a second restore of the same backup changes nothing', async () => {
    const stored = remoteSnapshot([contact('x', 2, 'a')], [{ pubkey: PUB('1'), state: 'friend', version: 2, changeId: 'b', closedAt: 0 }])
    const { service } = setup({ stored })

    await service.restore()

    expect(await service.restore()).toEqual({ ok: true, value: { found: true, contacts: 0, relations: 0 } })
  })

  it('reports only the relations it really wrote', async () => {
    const { service, relations } = setup({
      relations: [relation('1', 1, 'a')],
      stored: remoteSnapshot([], [{ pubkey: PUB('1'), state: 'blocked', version: 2, changeId: 'b', closedAt: 0 }]),
    })
    const update = relations.repo.update as ReturnType<typeof vi.fn>
    const real = update.getMockImplementation()! as (p: string, c: never) => unknown
    update.mockImplementationOnce(async (pubkey: string, change: never) => {
      relations.rows.set(pubkey, relation('1', 9, 'mine', { state: 'friend' }))
      return real(pubkey, change)
    })

    expect(await service.restore()).toEqual({ ok: true, value: { found: true, contacts: 0, relations: 0 } })
  })

  it('on a race the copy that wins the merge stays, even at the same version, and closedAt still moves forward', async () => {
    const { service, relations } = setup({
      relations: [relation('1', 1, 'a', { closedAt: 100 })],
      stored: remoteSnapshot([], [
        { pubkey: PUB('1'), state: 'blocked', version: 5, changeId: 'b', closedAt: 2000 },
        { pubkey: PUB('2'), state: 'friend', version: 2, changeId: 'b', closedAt: 0 },
      ]),
    })
    const update = relations.repo.update as ReturnType<typeof vi.fn>
    const real = update.getMockImplementation()! as (p: string, c: never) => unknown
    update.mockImplementation(async (pubkey: string, change: never) => {
      // This device changes both records before the restore writes them.
      if (pubkey === PUB('1')) relations.rows.set(pubkey, relation('1', 9, 'mine', { state: 'friend', closedAt: 100 }))
      if (pubkey === PUB('2')) relations.rows.set(pubkey, relation('2', 2, 'f', { state: 'blocked' }))
      return real(pubkey, change)
    })

    await service.restore()

    // v9 beats v5, but the later closedAt (2000) is kept.
    expect(relations.rows.get(PUB('1'))).toMatchObject({ state: 'friend', version: 9, closedAt: 2000, source: 'local' })
    // Same version: the higher change id ('f' over 'b') is this device's, so it stays.
    expect(relations.rows.get(PUB('2'))).toMatchObject({ state: 'blocked', changeId: 'f', source: 'local' })
  })
})

describe('AccountBackupService.restoreFrom', () => {
  it('merges the backup of another recovery phrase, the same way as restore', async () => {
    const { service, store, contacts } = setup({
      contacts: [contact('mine', 1, 'a')],
      stored: remoteSnapshot([contact('theirs', 1, 'b')]),
    })

    const result = await service.restoreFrom('old phrase')

    expect(store.load).toHaveBeenCalledWith({ mnemonic: 'old phrase' })
    expect(result).toEqual({ ok: true, value: { found: true, contacts: 1, relations: 0 } })
    expect([...contacts.rows.keys()].sort()).toEqual(['mine', 'theirs'])
  })

  it('takes the contacts and the blocks, not the friends and requests of the other wallet', async () => {
    const theirs = (c: string, state: BackupRelation['state'], extra: Partial<BackupRelation> = {}): BackupRelation => ({
      pubkey: PUB(c), state, version: 1, changeId: 'z', closedAt: 5, ...extra,
    })
    const { service, relations } = setup({
      stored: remoteSnapshot([], [
        theirs('1', 'friend'),
        theirs('2', 'outgoing', { requestedAt: 3 }),
        theirs('3', 'incoming', { receivedAt: 3 }),
        theirs('4', 'none'),
        theirs('5', 'blocked'),
      ]),
    })

    const result = await service.restoreFrom('old phrase')

    expect(result).toEqual({ ok: true, value: { found: true, contacts: 0, relations: 1 } })
    expect([...relations.rows.keys()]).toEqual([PUB('5')])
  })

  it('counts the contacts it brought back, not the deletions', async () => {
    const { service } = setup({ stored: remoteSnapshot([contact('a', 1, 'x'), mark('gone', 2, 'y')]) })

    expect(await service.restoreFrom('old phrase')).toEqual({ ok: true, value: { found: true, contacts: 1, relations: 0 } })
  })

  it('a restore of the wallet\'s own backup still brings its friends', async () => {
    const { service, relations } = setup({
      stored: remoteSnapshot([], [{ pubkey: PUB('1'), state: 'friend', version: 1, changeId: 'z', closedAt: 0 }]),
    })

    await service.restore()

    expect(relations.rows.get(PUB('1'))).toMatchObject({ state: 'friend' })
  })

  it('passes a refused phrase through and leaves the stores alone', async () => {
    const { service, contacts } = setup({ loadError: 'invalid' })

    expect(await service.restoreFrom('nope')).toEqual({ ok: false, error: 'invalid' })
    expect(contacts.repo.saveAll).not.toHaveBeenCalled()
  })

  it('reads the other wallet with the phrase, and a later save reads this wallet\'s own backup', async () => {
    const { service, store } = setup({ stored: null })

    await service.restoreFrom('old phrase')
    await service.backupNow()

    expect(store.load).toHaveBeenCalledTimes(2)
    expect(store.load).toHaveBeenNthCalledWith(1, { mnemonic: 'old phrase' })
    expect(store.load).toHaveBeenNthCalledWith(2, undefined)
  })
})

describe('AccountBackupService tells the listeners what a restore wrote', () => {
  it('says contacts and relations changed after a phrase restore that wrote them', async () => {
    const { service, emit } = setup({
      stored: remoteSnapshot([contact('a', 1, 'x')], [{ pubkey: PUB('1'), state: 'blocked', version: 1, changeId: 'z', closedAt: 0 }]),
    })

    await service.restoreFrom('old phrase')

    expect(emit).toHaveBeenCalledWith({ type: 'contacts:changed', payload: {} })
    expect(emit).toHaveBeenCalledWith({ type: 'relations:changed', payload: {} })
  })

  it('says only what changed, and nothing when nothing was written', async () => {
    const onlyContacts = setup({ stored: remoteSnapshot([contact('a', 1, 'x')]) })
    await onlyContacts.service.restoreFrom('old phrase')
    expect(onlyContacts.emit).toHaveBeenCalledTimes(1)
    expect(onlyContacts.emit).toHaveBeenCalledWith({ type: 'contacts:changed', payload: {} })

    const nothing = setup({ stored: null })
    await nothing.service.restoreFrom('old phrase')
    await nothing.service.restore()
    expect(nothing.emit).not.toHaveBeenCalled()
  })

  it('says it after an own restore too, but not for the read inside the first save, which saves right after', async () => {
    const own = setup({ stored: remoteSnapshot([contact('a', 1, 'x')]) })
    await own.service.restore()
    expect(own.emit).toHaveBeenCalledWith({ type: 'contacts:changed', payload: {} })

    const first = setup({ stored: remoteSnapshot([contact('a', 1, 'x')]) })
    await first.service.backupNow()
    expect(first.emit).not.toHaveBeenCalled()
    expect(first.store.save).toHaveBeenCalledTimes(1)
  })

  it('says nothing when the restore failed', async () => {
    const { service, emit } = setup({ loadError: 'unavailable' })

    await service.restoreFrom('old phrase')

    expect(emit).not.toHaveBeenCalled()
  })
})

describe('AccountBackupService when something goes wrong', () => {
  it('reads again after the restore failed to write, and does not save over the stored backup in between', async () => {
    const { service, store, contacts } = setup({ stored: remoteSnapshot([contact('theirs', 1, 'b')]) })
    const saveAll = contacts.repo.saveAll as ReturnType<typeof vi.fn>
    saveAll.mockRejectedValueOnce(new Error('quota'))

    await expect(service.backupNow()).rejects.toThrow('quota')
    expect(store.save).not.toHaveBeenCalled()

    expect((await service.backupNow()).ok).toBe(true)
    expect(store.load).toHaveBeenCalledTimes(2)
    expect(saved(store).contacts.map((c) => c.id)).toEqual(['theirs'])
  })

  it('a save that starts while a restore is still writing waits for it', async () => {
    const { service, store, contacts } = setup({ stored: remoteSnapshot([contact('theirs', 1, 'b')]) })
    const saveAll = contacts.repo.saveAll as ReturnType<typeof vi.fn>
    const real = saveAll.getMockImplementation()! as (items: never) => unknown
    let release!: () => void
    saveAll.mockImplementationOnce(async (items: never) => {
      await new Promise<void>((resolve) => { release = resolve })
      return real(items)
    })

    const restoring = service.restore()
    const saving = service.backupNow()
    await new Promise((r) => setTimeout(r, 0))
    expect(store.save).not.toHaveBeenCalled()
    release()
    await Promise.all([restoring, saving])

    expect(saved(store).contacts.map((c) => c.id)).toEqual(['theirs'])
  })

  it('passes a failed save through', async () => {
    const { service, store } = setup({ contacts: [contact('mine', 1, 'a')] })
    store.save.mockResolvedValueOnce(Err('unavailable'))

    expect(await service.backupNow()).toEqual({ ok: false, error: 'unavailable' })
  })
})

describe('AccountBackupService snapshots are always readable', () => {
  it('what it saves passes parseSnapshot, with the stored backup merged in', async () => {
    const { service, store } = setup({
      contacts: [contact('a', 1, 'x'), mark('gone', 2, 'y')],
      relations: [relation('1', 3, 'z', { source: 'backup' })],
      stored: remoteSnapshot([contact('b', 1, 'q')], [{ pubkey: PUB('2'), state: 'blocked', version: 1, changeId: 'w', closedAt: 5 }]),
    })

    await service.backupNow()

    const out = saved(store)
    expect(parseSnapshot(out).ok).toBe(true)
    expect(out.relations.map((r) => r.pubkey)).toEqual([PUB('1'), PUB('2')])
    expect(out.relations.every((r) => !('source' in r))).toBe(true)
  })

  it('a closedAt from a clock that ran fast does not make the file unreadable', async () => {
    const { service, store } = setup({ relations: [relation('1', 1, 'a', { state: 'none', closedAt: 1000 + 3_600_000 })] })

    await service.backupNow()

    expect(saved(store).createdAt).toBeGreaterThanOrEqual(1000 + 3_600_000)
    expect(parseSnapshot(saved(store)).ok).toBe(true)
  })

  it('refuses to save what a later read would refuse', async () => {
    const { service, store } = setup({ contacts: [contact('a', 1, 'x', 'n'.repeat(5000))] })

    expect(await service.backupNow()).toEqual({ ok: false, error: 'invalid' })
    expect(store.save).not.toHaveBeenCalled()
  })
})

describe('the number of my receive key', () => {
  const stored = (inboxEpoch?: number): BackupSnapshot => ({ ...remoteSnapshot(), ...(inboxEpoch === undefined ? {} : { inboxEpoch }) })
  const friendOf = (id: string) => [relation(id, 1, 'a')]

  it('goes into every save', async () => {
    const { service, store } = setup({ epoch: 2, relations: friendOf('1') })

    await service.backupNow()

    expect(saved(store).inboxEpoch).toBe(2)
  })

  it('is saved as 0 for a wallet that never replaced its key', async () => {
    const { service, store } = setup({ epoch: 0, relations: friendOf('1') })

    await service.backupNow()

    expect(saved(store).inboxEpoch).toBe(0)
  })

  it('is left out of the save when no store keeps it', async () => {
    const { service, store } = setup({ epoch: null, relations: friendOf('1') })

    await service.backupNow()

    expect(saved(store)).not.toHaveProperty('inboxEpoch')
  })

  it('is taken from a restored backup when that one is higher, here and in the next save', async () => {
    const { service, store, inboxEpoch } = setup({ epoch: 0, stored: stored(3), relations: friendOf('1') })

    await service.restore()

    expect(inboxEpoch.set).toHaveBeenCalledExactlyOnceWith(3)
    await service.backupNow()
    expect(saved(store).inboxEpoch).toBe(3)
  })

  it('is taken when a save reads the backup first, since that is where a second device meets it', async () => {
    const { service, inboxEpoch } = setup({ epoch: 0, stored: stored(2), relations: friendOf('1') })

    await service.backupNow()

    expect(inboxEpoch.set).toHaveBeenCalledWith(2)
  })

  it('never goes down: an older backup does not bring back a key that was replaced', async () => {
    const { service, inboxEpoch, store } = setup({ epoch: 5, stored: stored(1), relations: friendOf('1') })

    await service.restore()
    await service.backupNow()

    expect(inboxEpoch.set).not.toHaveBeenCalled()
    expect(saved(store).inboxEpoch).toBe(5)
  })

  it('is not lowered in a save when the store could not keep the number it was given', async () => {
    const { service, store, inboxEpoch } = setup({ epoch: 0, stored: stored(3), relations: friendOf('1') })
    inboxEpoch.set.mockImplementation(() => {}) // a storage that refuses to write: get() stays 0

    await service.backupNow()

    expect(saved(store).inboxEpoch).toBe(3)
  })

  it('does not put another wallet’s number into a later save', async () => {
    const { service, store } = setup({ epoch: 1, relations: friendOf('1') })
    // The other wallet's backup holds 9; this wallet's own holds nothing.
    store.load.mockImplementation(async (from?: { mnemonic: string }) => Ok(from ? stored(9) : null))

    await service.restoreFrom('some words')
    await service.backupNow()

    expect(saved(store).inboxEpoch).toBe(1)
  })

  it('is untouched by a backup that has none', async () => {
    const { service, inboxEpoch } = setup({ epoch: 2, stored: stored(), relations: friendOf('1') })

    await service.restore()

    expect(inboxEpoch.set).not.toHaveBeenCalled()
  })

  it('is not taken from another wallet’s backup, which says nothing about this wallet’s key', async () => {
    const { service, inboxEpoch } = setup({ epoch: 0, stored: stored(9) })

    await service.restoreFrom('some words')

    expect(inboxEpoch.set).not.toHaveBeenCalled()
  })
})
