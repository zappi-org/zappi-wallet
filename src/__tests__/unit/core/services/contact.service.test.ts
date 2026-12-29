import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { EventBus } from '@/core/events/event-bus'
import { ContactService } from '@/core/services/contact.service'
import type { ContactRepository } from '@/core/ports/driven/contact.repository.port'
import { classifyAddress, type Contact } from '@/core/domain/contact'

function createMockRepo(): ContactRepository {
  return {
    save: vi.fn(),
    getById: vi.fn().mockResolvedValue(null),
    list: vi.fn().mockResolvedValue([]),
    listAll: vi.fn().mockResolvedValue([]),
    saveAll: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    deleteAll: vi.fn(),
    findByAddress: vi.fn().mockResolvedValue(null),
  }
}

describe('ContactService', () => {
  let service: ContactService
  let repo: ContactRepository

  beforeEach(() => {
    repo = createMockRepo()
    service = new ContactService(repo)
  })

  describe('create', () => {
    it('creates contact with multiple addresses', async () => {
      const contact = await service.create({
        name: 'Alice',
        addresses: [
          { value: 'alice@domain.test', type: 'nip05' },
          { value: 'npub1abc...', type: 'npub', label: '회사' },
        ],
      })

      expect(contact.name).toBe('Alice')
      expect(contact.addresses).toHaveLength(2)
      expect(contact.addresses[0].value).toBe('alice@domain.test')
      expect(contact.addresses[0].type).toBe('nip05')
      expect(contact.addresses[1].type).toBe('npub')
      expect(contact.addresses[1].label).toBe('회사')
      expect(contact.id).toBeTruthy()
      expect(contact.addresses.every((a) => a.id)).toBe(true)
      expect(new Set(contact.addresses.map((a) => a.id)).size).toBe(2)
      expect(contact.createdAt).toBeGreaterThan(0)
      expect(contact).toMatchObject({ version: 1, changeId: expect.stringMatching(/^[0-9a-f]{32}$/) })
      expect(repo.save).toHaveBeenCalledWith(contact)
    })

    it('creates contact with single address', async () => {
      const contact = await service.create({
        name: 'Bob',
        addresses: [
          { value: 'lno1...', type: 'bolt12' },
        ],
      })

      expect(contact.addresses).toHaveLength(1)
      expect(contact.addresses[0].type).toBe('bolt12')
    })
  })

  describe('list', () => {
    it('delegates to repository', async () => {
      const contacts: Contact[] = [
        { id: '1', name: 'Alice', addresses: [{ id: 'a1', value: 'alice@test', type: 'nip05' }], createdAt: 1000, updatedAt: 1000, version: 1, changeId: 'x' },
        { id: '2', name: 'Bob', addresses: [{ id: 'a2', value: 'npub1...', type: 'npub' }], createdAt: 2000, updatedAt: 2000, version: 1, changeId: 'x' },
      ]
      vi.mocked(repo.list).mockResolvedValue(contacts)

      const result = await service.list()

      expect(result).toHaveLength(2)
      expect(result[0].name).toBe('Alice')
    })
  })

  describe('getById', () => {
    it('returns contact when found', async () => {
      const contact: Contact = {
        id: '1', name: 'Alice',
        addresses: [{ id: 'a1', value: 'alice@test', type: 'nip05' }],
        createdAt: 1000, updatedAt: 1000, version: 1, changeId: 'x',
      }
      vi.mocked(repo.getById).mockResolvedValue(contact)

      const result = await service.getById('1')
      expect(result?.name).toBe('Alice')
    })

    it('returns null when not found', async () => {
      const result = await service.getById('nonexistent')
      expect(result).toBeNull()
    })
  })

  describe('findByAddress', () => {
    it('delegates to repository', async () => {
      const contact: Contact = {
        id: '1', name: 'Alice',
        addresses: [{ id: 'a1', value: 'alice@test', type: 'nip05' }],
        createdAt: 1000, updatedAt: 1000, version: 1, changeId: 'x',
      }
      vi.mocked(repo.findByAddress).mockResolvedValue(contact)

      const result = await service.findByAddress('alice@test')
      expect(result?.name).toBe('Alice')
    })
  })

  describe('update and delete', () => {
    /** A repository that applies the callbacks the way the real one does, to one stored contact. */
    function withStored(stored: Contact | null) {
      const rows = new Map<string, Contact | 'deleted'>(stored ? [[stored.id, stored]] : [])
      const fake = createMockRepo()
      fake.update = vi.fn(async (id, change) => {
        const row = rows.get(id)
        if (row && row !== 'deleted') rows.set(id, change(row))
      })
      fake.delete = vi.fn(async (id, stampOf) => {
        const row = rows.get(id)
        if (row && row !== 'deleted') rows.set(id, { ...row, ...stampOf(row), name: '', addresses: [] })
      })
      return { rows, service: new ContactService(fake) }
    }
    const alice = (extra: Partial<Contact> = {}): Contact => ({
      id: '1', name: 'Alice', addresses: [], createdAt: 1, updatedAt: 1, version: 3, changeId: 'old', ...extra,
    })

    it('counts the change: next version and a fresh change id', async () => {
      const { rows, service } = withStored(alice())

      await service.update('1', { name: 'Alice 2' })

      const saved = rows.get('1') as Contact
      expect(saved).toMatchObject({ name: 'Alice 2', version: 4 })
      expect(saved.changeId).toMatch(/^[0-9a-f]{32}$/)
      expect(saved.changeId).not.toBe('old')
    })

    it('stamps a new time', async () => {
      const { rows, service } = withStored(alice())

      await service.update('1', { name: 'Alice Updated' })

      expect((rows.get('1') as Contact).updatedAt).toBeGreaterThan(1)
    })

    describe('default address', () => {
      const two = (extra: Partial<Contact> = {}): Contact => alice({
        addresses: [
          { id: 'a1', value: 'bob@zappi.space', type: 'nip05' },
          { id: 'a2', value: 'bob@getalby.com', type: 'nip05' },
        ],
        ...extra,
      })

      it('is set by the address value and stored by its id', async () => {
        const { rows, service } = withStored(two())
        await service.update('1', { defaultAddress: 'bob@getalby.com' })
        expect((rows.get('1') as Contact).defaultAddressId).toBe('a2')
      })

      it('is cleared by null', async () => {
        const { rows, service } = withStored(two({ defaultAddressId: 'a1' }))
        await service.update('1', { defaultAddress: null })
        expect(rows.get('1') as Contact).not.toHaveProperty('defaultAddressId')
      })

      it('stays through an update that does not mention it', async () => {
        const { rows, service } = withStored(two({ defaultAddressId: 'a1' }))
        await service.update('1', { name: 'Bob' })
        expect((rows.get('1') as Contact).defaultAddressId).toBe('a1')
      })

      it('is dropped when its address is removed', async () => {
        const { rows, service } = withStored(two({ defaultAddressId: 'a1' }))
        await service.update('1', { addresses: [{ value: 'bob@getalby.com', type: 'nip05' }] })
        expect(rows.get('1') as Contact).not.toHaveProperty('defaultAddressId')
      })

      it('follows its address when other addresses change', async () => {
        const { rows, service } = withStored(two({ defaultAddressId: 'a2' }))
        await service.update('1', { addresses: [
          { value: 'bob@strike.me', type: 'nip05' },
          { value: 'bob@getalby.com', type: 'nip05' },
        ] })
        expect((rows.get('1') as Contact).defaultAddressId).toBe('a2')
      })

      it('is ignored when the value is not one of the addresses', async () => {
        const { rows, service } = withStored(two())
        await service.update('1', { defaultAddress: 'nobody@nowhere' })
        expect(rows.get('1') as Contact).not.toHaveProperty('defaultAddressId')
      })
    })

    it('does nothing for a contact that does not exist', async () => {
      const { rows, service } = withStored(null)

      await service.update('gone', { name: 'x' })
      await service.delete('gone')

      expect(rows.size).toBe(0)
    })

    it('replaces the addresses, giving a new one an id', async () => {
      const { rows, service } = withStored(alice())

      await service.update('1', { addresses: [{ value: 'newalice@test', type: 'nip05' }] })

      expect((rows.get('1') as Contact).addresses).toEqual([{ id: expect.any(String), value: 'newalice@test', type: 'nip05' }])
    })

    it('keeps the id of an address whose kind and value are unchanged', async () => {
      const { rows, service } = withStored(alice({ addresses: [{ id: 'keep-me', value: 'alice@test', type: 'nip05' }] }))

      await service.update('1', {
        addresses: [
          { value: 'alice@test', type: 'nip05', label: 'work' },
          { value: 'npub1new', type: 'npub' },
        ],
      })

      const { addresses } = rows.get('1') as Contact
      expect(addresses[0]).toMatchObject({ id: 'keep-me', label: 'work' })
      expect(addresses[1].id).not.toBe('keep-me')
    })

    it('leaves the addresses alone when only the name changes', async () => {
      const { rows, service } = withStored(alice({ addresses: [{ id: 'a', value: 'alice@test', type: 'nip05' }] }))

      await service.update('1', { name: 'Alice 2' })

      expect((rows.get('1') as Contact).addresses).toEqual([{ id: 'a', value: 'alice@test', type: 'nip05' }])
    })

    it('deletes with the next version and a fresh change id', async () => {
      const { rows, service } = withStored(alice())

      await service.delete('1')

      const mark = rows.get('1') as Contact
      expect(mark).toMatchObject({ version: 4, name: '', addresses: [] })
      expect(mark.changeId).toMatch(/^[0-9a-f]{32}$/)
      expect(mark.changeId).not.toBe('old')
    })
  })
})

describe('classifyAddress', () => {
  it.each([
    ['npub1abc', 'npub'],
    ['nprofile1abc', 'nprofile'],
    ['lno1abc', 'bolt12'],
    ['alice@domain.test', 'nip05'],
    ['  alice@domain.test  ', 'nip05'],
    ['  npub1abc ', 'npub'],
    ['something-else', 'custom'],
    ['', 'custom'],
  ])('%j is %s', (value, type) => {
    expect(classifyAddress(value)).toBe(type)
  })

  describe('telling the account backup', () => {
    const withBus = () => {
      const emit = vi.fn()
      const r = createMockRepo()
      return { emit, service: new ContactService(r, { emit } as unknown as EventBus), repo: r }
    }

    it('says contacts changed after a create, an edit and a delete', async () => {
      const { emit, service } = withBus()

      await service.create({ name: 'Alice', addresses: [] })
      await service.update('a', { name: 'Alicia' })
      await service.delete('a')

      expect(emit).toHaveBeenCalledTimes(3)
      expect(emit).toHaveBeenCalledWith({ type: 'contacts:changed', payload: {} })
    })

    it('says nothing when the change did not get stored', async () => {
      const { emit, service, repo: r } = withBus()
      ;(r.save as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('quota'))

      await expect(service.create({ name: 'Alice', addresses: [] })).rejects.toThrow('quota')

      expect(emit).not.toHaveBeenCalled()
    })

    it('works without a bus', async () => {
      await expect(new ContactService(createMockRepo()).create({ name: 'Alice', addresses: [] })).resolves.toBeDefined()
    })
  })
})
