import type { Contact, ContactAddress } from '@/core/domain/contact'

export interface ContactUseCase {
  list(): Promise<Contact[]>
  getById(id: string): Promise<Contact | null>
  findByAddress(address: string): Promise<Contact | null>
  create(params: CreateContactParams): Promise<Contact>
  update(id: string, params: UpdateContactParams): Promise<void>
  delete(id: string): Promise<void>
}

/** An address as the caller gives it; the service assigns or keeps its id. */
export type NewContactAddress = Omit<ContactAddress, 'id'>

export interface CreateContactParams {
  name: string
  addresses: NewContactAddress[]
}

export interface UpdateContactParams {
  name?: string
  addresses?: NewContactAddress[]
  /** The value of the address to send to without asking; `null` clears it. Left out, the current one stays (while its address does). */
  defaultAddress?: string | null
}
