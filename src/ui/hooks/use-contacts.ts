/**
 * useContacts — ContactUseCase driving adapter (hook)
 *
 * ServiceContext에서 ContactUseCase를 가져와 CRUD 제공.
 * UI 호환을 위해 domain Contact → legacy Contact 형식으로 변환하여 반환.
 * Phase 6에서 스크린별로 domain Contact으로 전환 예정.
 */

import { useCallback, useState, useEffect, useContext } from 'react'
import { ServiceContext } from './service-context-value'
import { classifyAddress, type Contact as DomainContact, type ContactAddress } from '@/core/domain/contact'

/** How the list and form screens classify an address (the domain keeps richer kinds). */
export type ContactListAddressType = 'lightning' | 'npub' | 'custom'

/** One-address view of a contact for the current screens, until they move to the domain model. */
export interface ContactListItem {
  id: string
  name: string
  address: string
  addressType: ContactListAddressType
  /** Every address, in the domain shape; `address` is the first of them. */
  addresses: ContactAddress[]
  /** The address a send goes to without asking, by id. */
  defaultAddressId?: string
  createdAt: number
  updatedAt: number
}

const LIST_TYPE: Record<string, ContactListAddressType> = {
  nip05: 'lightning',
  npub: 'npub',
  nprofile: 'npub',
}

function toListItem(contact: DomainContact): ContactListItem {
  const primary = contact.addresses[0]
  return {
    id: contact.id,
    name: contact.name,
    address: primary?.value ?? '',
    addressType: primary ? (LIST_TYPE[primary.type] ?? 'custom') : 'custom',
    addresses: contact.addresses,
    defaultAddressId: contact.defaultAddressId,
    createdAt: contact.createdAt,
    updatedAt: contact.updatedAt,
  }
}

export function useContacts() {
  const registry = useContext(ServiceContext)
  const [contacts, setContacts] = useState<ContactListItem[]>([])
  const [isLoading, setIsLoading] = useState(false)
  // True once the first load settles — consumers defer default-tab decisions
  // on it so the []→loaded flip doesn't animate as a phantom user action
  const [isReady, setIsReady] = useState(false)

  const loadContacts = useCallback(async () => {
    if (!registry?.contact) {
      setIsReady(true)
      return
    }
    setIsLoading(true)
    try {
      const domainContacts = await registry.contact.list()
      setContacts(domainContacts.map(toListItem))
    } finally {
      setIsLoading(false)
      setIsReady(true)
    }
  }, [registry?.contact])

  // Auto-load on mount
  useEffect(() => {
    loadContacts()
  }, [loadContacts])

  // Another screen's instance (the inbox sheet) may add a contact: the core announces every change.
  const eventBus = registry?.eventBus
  useEffect(() => {
    const off: unknown = eventBus?.on('contacts:changed', () => void loadContacts().catch(() => {}))
    // Some test stubs return a Promise instead of an unsubscribe function.
    return typeof off === 'function' ? (off as () => void) : undefined
  }, [eventBus, loadContacts])

  const createContact = useCallback(async (data: { name: string; addresses: string[] }) => {
    if (!registry?.contact) return null
    const contact = await registry.contact.create({
      name: data.name,
      addresses: data.addresses.map((value) => ({ value, type: classifyAddress(value) })),
    })
    await loadContacts()
    return toListItem(contact)
  }, [registry?.contact, loadContacts])

  const updateContact = useCallback(async (id: string, data: { name: string; addresses: string[]; defaultAddress?: string | null }) => {
    if (!registry?.contact) return
    // An address that is still there keeps its record (id, label); only new values are built.
    const current = (await registry.contact.getById(id))?.addresses ?? []
    await registry.contact.update(id, {
      name: data.name,
      addresses: data.addresses.map(
        (value) => current.find((a) => a.value === value) ?? { value, type: classifyAddress(value) },
      ),
      defaultAddress: data.defaultAddress,
    })
    await loadContacts()
  }, [registry?.contact, loadContacts])

  const deleteContact = useCallback(async (id: string) => {
    if (!registry?.contact) return
    await registry.contact.delete(id)
    await loadContacts()
  }, [registry?.contact, loadContacts])

  const findByAddress = useCallback(async (address: string): Promise<ContactListItem | null> => {
    if (!registry?.contact) return null
    const contact = await registry.contact.findByAddress(address)
    return contact ? toListItem(contact) : null
  }, [registry?.contact])

  return {
    contacts,
    isLoading,
    isReady,
    loadContacts,
    createContact,
    updateContact,
    deleteContact,
    findByAddress,
  }
}
