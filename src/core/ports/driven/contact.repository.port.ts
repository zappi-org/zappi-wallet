import type { Contact, ContactStamp, ContactTombstone } from '@/core/domain/contact'

export type { Contact }

export interface ContactRepository {
  save(contact: Contact): Promise<void>
  getById(id: string): Promise<Contact | null>
  list(): Promise<Contact[]>
  /** Every contact including the marks of deleted ones; for building a backup. Not for screens. */
  listAll(): Promise<(Contact | ContactTombstone)[]>
  /** Writes contacts and deletion marks exactly as given, with no version change. For applying a restored backup. */
  saveAll(items: (Contact | ContactTombstone)[]): Promise<void>
  /**
   * Reads the contact, lets `change` make the new copy, and saves it, all in one transaction,
   * so two tabs cannot both build on the same version. `change` must be synchronous and must
   * count the change itself (version + changeId). Does nothing for a contact that is missing or deleted.
   */
  update(id: string, change: (current: Contact) => Contact): Promise<void>
  /**
   * Removes the contact's data and keeps only a mark with the stamp `stampOf` returns, in one
   * transaction like `update`. The contact no longer appears in any read. Does nothing for a
   * contact that is missing or already deleted.
   */
  delete(id: string, stampOf: (current: Contact) => ContactStamp): Promise<void>
  deleteAll(): Promise<void>
  findByAddress(address: string): Promise<Contact | null>
}
