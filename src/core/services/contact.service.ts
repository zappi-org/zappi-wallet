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
    const { addresses, ...rest } = params
    await this.repo.update(id, (current) => ({
      ...current,
      ...rest,
      // An address that keeps its kind and value keeps its id, so later per-address state stays attached.
      ...(addresses && {
        addresses: addresses.map((a): ContactAddress => ({
          ...a,
          id: current.addresses.find((e) => e.type === a.type && e.value === a.value)?.id ?? crypto.randomUUID(),
        })),
      }),
      updatedAt: Date.now(),
      version: current.version + 1,
      changeId: randomChangeId(),
    }))
    this.changed()
  }

  async delete(id: string): Promise<void> {
    await this.repo.delete(id, (current) => ({ version: current.version + 1, changeId: randomChangeId() }))
    this.changed()
  }
}
