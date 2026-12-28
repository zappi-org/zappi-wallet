import type {
  ContactRepository,
} from '@/core/ports/driven/contact.repository.port'
import type { Contact } from '@/core/domain/contact'
import { getDatabase } from './schema'
import { toContact, toRecord } from './contact-record'

export class DexieContactRepository implements ContactRepository {
  private get table() {
    return getDatabase().contacts
  }

  async save(contact: Contact): Promise<void> {
    await this.table.put(toRecord(contact))
  }

  async getById(id: string): Promise<Contact | null> {
    const record = await this.table.get(id)
    return record ? toContact(record) : null
  }

  async list(): Promise<Contact[]> {
    const results = await this.table.orderBy('name').toArray()
    return results.map(toContact)
  }

  async update(id: string, patch: Partial<Contact>): Promise<void> {
    const existing = await this.table.get(id)
    if (!existing) return
    await this.table.put(toRecord({ ...toContact(existing), ...patch }))
  }

  async delete(id: string): Promise<void> {
    await this.table.delete(id)
  }

  async deleteAll(): Promise<void> {
    await this.table.clear()
  }

  async findByAddress(address: string): Promise<Contact | null> {
    const record = await this.table.where('addressValues').equals(address).first()
    return record ? toContact(record) : null
  }
}
