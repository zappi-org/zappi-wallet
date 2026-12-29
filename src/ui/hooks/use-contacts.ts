/**
 * useContacts — ContactUseCase driving adapter (hook)
 *
 * ServiceContext에서 ContactUseCase를 가져와 CRUD 제공.
 * UI 호환을 위해 domain Contact → legacy Contact 형식으로 변환하여 반환.
 * Phase 6에서 스크린별로 domain Contact으로 전환 예정.
 */

import { useCallback, useState, useEffect, useContext } from 'react'
import { ServiceContext } from './service-context-value'
import { classifyAddress, type Contact as DomainContact } from '@/core/domain/contact'

/** How the list and form screens classify an address (the domain keeps richer kinds). */
export type ContactListAddressType = 'lightning' | 'npub' | 'custom'

/** One-address view of a contact for the current screens, until they move to the domain model. */
export interface ContactListItem {
  id: string
  name: string
  address: string
  addressType: ContactListAddressType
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

  const createContact = useCallback(async (data: { name: string; address: string; addressType: ContactListAddressType }) => {
    if (!registry?.contact) return null
    const contact = await registry.contact.create({
      name: data.name,
      addresses: [{ value: data.address, type: classifyAddress(data.address) }],
    })
    await loadContacts()
    return toListItem(contact)
  }, [registry?.contact, loadContacts])

  const updateContact = useCallback(async (id: string, data: { name: string; address: string; addressType: ContactListAddressType }) => {
    if (!registry?.contact) return
    // The form edits the first address only; any further addresses stay as they are.
    const [first, ...others] = (await registry.contact.getById(id))?.addresses ?? []
    const edited = first?.value === data.address
      ? first
      : { value: data.address, type: classifyAddress(data.address) }
    await registry.contact.update(id, { name: data.name, addresses: [edited, ...others] })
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
