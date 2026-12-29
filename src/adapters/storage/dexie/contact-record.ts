import { classifyAddress, type Contact, type ContactAddress, type ContactStamp } from '@/core/domain/contact'

/**
 * The change id of a contact that existed before contacts were versioned. It is the same on
 * every device on purpose: two devices that upgrade the same contact must not end up with
 * different ids, or the first merge would pick a winner by chance.
 */
export const LEGACY_CHANGE_ID = '0'.repeat(32)

/**
 * Stored shape of a contact. `addressValues` is a multi-entry index for lookups by address.
 * A deleted contact stays as a record with `deleted: true` and no name or addresses, so a
 * backup merge can tell "deleted" from "never had it".
 */
export interface ContactRecord {
  id: string
  name: string
  addresses: ContactAddress[]
  addressValues: string[]
  defaultAddressId?: string
  createdAt: number
  updatedAt: number
  version: number
  changeId: string
  deleted?: true
}

export function toRecord(contact: Contact): ContactRecord {
  return { ...contact, addressValues: contact.addresses.map((a) => a.value) }
}

/** Only for a live record: callers skip the deleted ones. */
export function toContact(record: ContactRecord): Contact {
  const { addressValues: _index, deleted: _deleted, ...contact } = record
  return contact
}

export function toTombstone(record: ContactRecord, stamp: ContactStamp): ContactRecord {
  const { defaultAddressId: _default, ...rest } = record
  return { ...rest, name: '', addresses: [], addressValues: [], deleted: true, ...stamp }
}

/**
 * Idempotent on purpose: the single latest-version declaration runs this upgrade again
 * on every later schema bump, so a row that is already migrated must pass through unchanged.
 *
 * Upgrades a pre-v27 row (one `address` + `addressType`) in place: one row becomes
 * one contact with one address. Rows are never merged, and the address kind is
 * read from the value because the old `addressType` mislabelled some (a bolt12
 * offer was stored as an email-like address).
 */
export function migrateLegacyContactRow(row: Record<string, unknown>): void {
  if (!Array.isArray(row.addresses)) {
    const value = typeof row.address === 'string' ? row.address : ''
    row.addresses = value
      ? [{ id: crypto.randomUUID(), value, type: classifyAddress(value) }]
      : []
  }
  delete row.address
  delete row.addressType
  if (typeof row.version !== 'number') row.version = 1
  if (typeof row.changeId !== 'string') row.changeId = LEGACY_CHANGE_ID
  row.addressValues = (row.addresses as ContactAddress[]).map((a) => a.value)
}
