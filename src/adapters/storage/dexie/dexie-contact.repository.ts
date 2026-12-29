import type {
  ContactRepository,
} from '@/core/ports/driven/contact.repository.port'
import type { Contact, ContactStamp, ContactTombstone } from '@/core/domain/contact'
import { getDatabase } from './schema'
import { toContact, toRecord, toTombstone } from './contact-record'

export class DexieContactRepository implements ContactRepository {
  private get table() {
    return getDatabase().contacts
  }

  async save(contact: Contact): Promise<void> {
    await this.table.put(toRecord(contact))
  }

  async getById(id: string): Promise<Contact | null> {
    const record = await this.table.get(id)
    return record && !record.deleted ? toContact(record) : null
  }

  async list(): Promise<Contact[]> {
    const results = await this.table.orderBy('name').filter((r) => !r.deleted).toArray()
    return results.map(toContact)
  }

  async listAll(): Promise<(Contact | ContactTombstone)[]> {
    const records = await this.table.orderBy('name').toArray()
    return records.map((r) =>
      r.deleted ? { id: r.id, version: r.version, changeId: r.changeId, deleted: true as const } : toContact(r),
    )
  }

  async saveAll(items: (Contact | ContactTombstone)[]): Promise<void> {
    await this.table.bulkPut(
      items.map((item) =>
        'deleted' in item
          ? { id: item.id, name: '', addresses: [], addressValues: [], createdAt: 0, updatedAt: 0, version: item.version, changeId: item.changeId, deleted: true as const }
          : toRecord(item),
      ),
    )
  }

  update(id: string, change: (current: Contact) => Contact): Promise<void> {
    // Read-write transactions on one table run one after another, in every tab.
    return getDatabase().transaction('rw', this.table, async () => {
      const existing = await this.table.get(id)
      if (!existing || existing.deleted) return
      await this.table.put(toRecord(change(toContact(existing))))
    })
  }

  delete(id: string, stampOf: (current: Contact) => ContactStamp): Promise<void> {
    return getDatabase().transaction('rw', this.table, async () => {
      const existing = await this.table.get(id)
      if (!existing || existing.deleted) return
      await this.table.put(toTombstone(existing, stampOf(toContact(existing))))
    })
  }

  async deleteAll(): Promise<void> {
    await this.table.clear()
  }

  async findByAddress(address: string): Promise<Contact | null> {
    const record = await this.table.where('addressValues').equals(address).filter((r) => !r.deleted).first()
    return record ? toContact(record) : null
  }
}
