import { classifyAddress, type Contact, type ContactAddress } from '@/core/domain/contact'

/** Stored shape of a contact. `addressValues` is a multi-entry index for lookups by address. */
export interface ContactRecord {
  id: string
  name: string
  addresses: ContactAddress[]
  addressValues: string[]
  createdAt: number
  updatedAt: number
}

export function toRecord(contact: Contact): ContactRecord {
  return { ...contact, addressValues: contact.addresses.map((a) => a.value) }
}

export function toContact(record: ContactRecord): Contact {
  const { addressValues: _index, ...contact } = record
  return contact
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
  row.addressValues = (row.addresses as ContactAddress[]).map((a) => a.value)
}
