/**
 * Contact — a person in the address book, with one or more addresses.
 */

/** Address kinds the app can resolve to a way of paying. */
export type ResolvableAddressType = 'npub' | 'nprofile' | 'nip05' | 'bolt12'

/** `custom` only holds legacy values the app cannot classify; nothing resolves it. */
export type ContactAddressType = ResolvableAddressType | 'custom'

export interface ContactAddress {
  /** Stable id of this address within its contact. */
  id: string
  value: string
  type: ContactAddressType
  label?: string
  capabilities?: Record<string, unknown>
}

export interface Contact {
  id: string
  name: string
  addresses: ContactAddress[]
  /** The address a send goes to without asking. It is one of `addresses` (by id) or absent. */
  defaultAddressId?: string
  createdAt: number
  updatedAt: number
  /** Counts changes to this contact. When two copies are merged, the higher one wins. */
  version: number
  /** Random 16 bytes as hex. Breaks a tie between two copies at the same version. */
  changeId: string
}

/** Marks a deleted contact. It keeps the deletion ahead of any older copy that still has the contact. */
export interface ContactStamp {
  version: number
  changeId: string
}

/** What stays of a deleted contact: only the mark, so a backup merge can tell "deleted" from "never had it". */
export interface ContactTombstone extends ContactStamp {
  id: string
  deleted: true
}

/** Reads the address kind from the value alone; anything unrecognised is `custom`. */
export function classifyAddress(value: string): ContactAddressType {
  const v = value.trim()
  if (v.startsWith('npub1')) return 'npub'
  if (v.startsWith('nprofile1')) return 'nprofile'
  if (v.startsWith('lno1')) return 'bolt12'
  if (v.includes('@')) return 'nip05'
  return 'custom'
}
