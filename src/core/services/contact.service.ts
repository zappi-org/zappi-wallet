/**
 * ContactService — ContactUseCase 구현
 *
 * ContactRepository port를 통해 연락처 CRUD.
 */

import type {
  ContactUseCase,
  CreateContactParams,
  UpdateContactParams,
} from '@/core/ports/driving/contact.usecase'
import type { Contact, ContactAddress } from '@/core/domain/contact'
import type { ContactRepository } from '@/core/ports/driven/contact.repository.port'
import type { EventBus } from '@/core/events/event-bus'
import { randomChangeId } from './change-id'

export class ContactService implements ContactUseCase {
  constructor(
    private repo: ContactRepository,
    private eventBus?: EventBus,
  ) {}

  private changed(): void {
    this.eventBus?.emit({ type: 'contacts:changed', payload: {} })
  }

  async list(): Promise<Contact[]> {
    return this.repo.list()
  }

  async getById(id: string): Promise<Contact | null> {
    return this.repo.getById(id)
  }

  async findByAddress(address: string): Promise<Contact | null> {
    return this.repo.findByAddress(address)
  }

  async create(params: CreateContactParams): Promise<Contact> {
    const now = Date.now()
    const contact: Contact = {
      id: crypto.randomUUID(),
      name: params.name,
      addresses: params.addresses.map((a) => ({ ...a, id: crypto.randomUUID() })),
      createdAt: now,
      updatedAt: now,
      version: 1,
      changeId: randomChangeId(),
    }
    await this.repo.save(contact)
    this.changed()
    return contact
  }

  async update(id: string, params: UpdateContactParams): Promise<void> {
    const { addresses, defaultAddress, ...rest } = params
    await this.repo.update(id, (current) => {
      // An address that keeps its kind and value keeps its id, so later per-address state stays attached.
      const next = addresses
        ? addresses.map((a): ContactAddress => ({
            ...a,
            id: current.addresses.find((e) => e.type === a.type && e.value === a.value)?.id ?? crypto.randomUUID(),
          }))
        : current.addresses
      const wanted = defaultAddress === undefined
        ? current.defaultAddressId
        : defaultAddress === null ? undefined : next.find((a) => a.value === defaultAddress)?.id
      // A default whose address is gone is dropped.
      const defaultAddressId = next.some((a) => a.id === wanted) ? wanted : undefined
      const { defaultAddressId: _old, ...base } = current
      return {
        ...base,
        ...rest,
        addresses: next,
        ...(defaultAddressId && { defaultAddressId }),
        updatedAt: Date.now(),
        version: current.version + 1,
        changeId: randomChangeId(),
      }
    })
    this.changed()
  }

  async delete(id: string): Promise<void> {
    await this.repo.delete(id, (current) => ({ version: current.version + 1, changeId: randomChangeId() }))
    this.changed()
  }
}
