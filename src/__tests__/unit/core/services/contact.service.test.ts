import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ContactService } from '@/core/services/contact.service'
import type { ContactRepository } from '@/core/ports/driven/contact.repository.port'
import { classifyAddress, type Contact } from '@/core/domain/contact'

function createMockRepo(): ContactRepository {
  return {
    save: vi.fn(),
    getById: vi.fn().mockResolvedValue(null),
    list: vi.fn().mockResolvedValue([]),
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
        { id: '1', name: 'Alice', addresses: [{ id: 'a1', value: 'alice@test', type: 'nip05' }], createdAt: 1000, updatedAt: 1000 },
        { id: '2', name: 'Bob', addresses: [{ id: 'a2', value: 'npub1...', type: 'npub' }], createdAt: 2000, updatedAt: 2000 },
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
        createdAt: 1000, updatedAt: 1000,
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
        createdAt: 1000, updatedAt: 1000,
      }
      vi.mocked(repo.findByAddress).mockResolvedValue(contact)

      const result = await service.findByAddress('alice@test')
      expect(result?.name).toBe('Alice')
    })
  })

  describe('update', () => {
    it('updates with new timestamp', async () => {
      await service.update('1', { name: 'Alice Updated' })

      expect(repo.update).toHaveBeenCalledWith('1', expect.objectContaining({
        name: 'Alice Updated',
        updatedAt: expect.any(Number),
      }))
    })

    it('updates addresses, giving a new address an id', async () => {
      await service.update('1', {
        addresses: [
          { value: 'newalice@test', type: 'nip05' },
        ],
      })

      expect(repo.update).toHaveBeenCalledWith('1', expect.objectContaining({
        addresses: [{ id: expect.any(String), value: 'newalice@test', type: 'nip05' }],
      }))
    })

    it('keeps the id of an address whose kind and value are unchanged', async () => {
      vi.mocked(repo.getById).mockResolvedValue({
        id: '1',
        name: 'Alice',
        addresses: [{ id: 'keep-me', value: 'alice@test', type: 'nip05' }],
        createdAt: 1,
        updatedAt: 1,
      })

      await service.update('1', {
        addresses: [
          { value: 'alice@test', type: 'nip05', label: 'work' },
          { value: 'npub1new', type: 'npub' },
        ],
      })

      const patch = vi.mocked(repo.update).mock.calls[0][1]
      expect(patch.addresses?.[0]).toMatchObject({ id: 'keep-me', label: 'work' })
      expect(patch.addresses?.[1].id).not.toBe('keep-me')
    })
  })

  describe('delete', () => {
    it('delegates to repository', async () => {
      await service.delete('1')
      expect(repo.delete).toHaveBeenCalledWith('1')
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
})
