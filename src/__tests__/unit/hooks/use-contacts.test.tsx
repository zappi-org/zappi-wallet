/**
 * useContacts — the one-address edit form must not drop a contact's other addresses.
 */
import { describe, it, expect, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { useContacts } from '@/ui/hooks/use-contacts'
import { ServiceContext } from '@/ui/hooks/service-context-value'
import type { ServiceRegistry } from '@/core/ports/driving/service-registry'
import type { Contact } from '@/core/domain/contact'

const alice: Contact = {
  id: 'c1',
  name: 'Alice',
  createdAt: 1,
  updatedAt: 1,
  version: 1,
  changeId: 'x',
  addresses: [
    { id: 'a1', value: 'alice@d.test', type: 'nip05', label: 'work' },
    { id: 'a2', value: 'npub1alice', type: 'npub' },
  ],
}

function setup() {
  const update = vi.fn().mockResolvedValue(undefined)
  const contact = {
    list: vi.fn().mockResolvedValue([alice]),
    getById: vi.fn().mockResolvedValue(alice),
    update,
  }
  const registry = { contact } as unknown as ServiceRegistry
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ServiceContext.Provider value={registry}>{children}</ServiceContext.Provider>
  )
  return { update, wrapper }
}

describe('useContacts.updateContact', () => {
  it('keeps the other addresses when only the name changes', async () => {
    const { update, wrapper } = setup()
    const { result } = renderHook(() => useContacts(), { wrapper })
    await waitFor(() => expect(result.current.isReady).toBe(true))

    await result.current.updateContact('c1', { name: 'Alice 2', address: 'alice@d.test', addressType: 'lightning' })

    expect(update).toHaveBeenCalledWith('c1', {
      name: 'Alice 2',
      addresses: [alice.addresses[0], alice.addresses[1]],
    })
  })

  it('replaces only the first address when it changes', async () => {
    const { update, wrapper } = setup()
    const { result } = renderHook(() => useContacts(), { wrapper })
    await waitFor(() => expect(result.current.isReady).toBe(true))

    await result.current.updateContact('c1', { name: 'Alice', address: 'alice@new.test', addressType: 'lightning' })

    expect(update).toHaveBeenCalledWith('c1', {
      name: 'Alice',
      addresses: [{ value: 'alice@new.test', type: 'nip05' }, alice.addresses[1]],
    })
  })
})
