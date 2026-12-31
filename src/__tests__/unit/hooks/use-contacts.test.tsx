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
  it('keeps the record of an address that stays and builds only the new ones', async () => {
    const { update, wrapper } = setup()
    const { result } = renderHook(() => useContacts(), { wrapper })
    await waitFor(() => expect(result.current.isReady).toBe(true))

    await result.current.updateContact('c1', { name: 'Alice 2', addresses: ['npub1alice', 'alice@new.test'] })

    expect(update).toHaveBeenCalledWith('c1', {
      name: 'Alice 2',
      addresses: [alice.addresses[1], { value: 'alice@new.test', type: 'nip05' }],
    })
  })
})

describe('useContacts reacts to contacts:changed', () => {
  const bus = (on: (type: string, fn: () => void) => unknown) => ({ on })
  const wrap = (registry: unknown) => ({ children }: { children: ReactNode }) => (
    <ServiceContext.Provider value={registry as ServiceRegistry}>{children}</ServiceContext.Provider>
  )

  it('reloads and exposes the new list, and stops listening on unmount', async () => {
    let fire = () => {}
    const off = vi.fn()
    const on = vi.fn((_type: string, fn: () => void) => { fire = fn; return off })
    const list = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([alice])
    const { result, unmount } = renderHook(() => useContacts(), { wrapper: wrap({ contact: { list }, eventBus: bus(on) }) })
    await waitFor(() => expect(result.current.isReady).toBe(true))
    expect(on).toHaveBeenCalledWith('contacts:changed', expect.any(Function))
    expect(result.current.contacts).toEqual([])

    fire()
    await waitFor(() => expect(result.current.contacts.map((c) => c.name)).toEqual(['Alice']))
    unmount()
    expect(off).toHaveBeenCalledTimes(1)
  })

  it('does not throw when on() returns a Promise', async () => {
    const list = vi.fn().mockResolvedValue([])
    const { result } = renderHook(() => useContacts(), { wrapper: wrap({ contact: { list }, eventBus: bus(() => Promise.resolve()) }) })
    await waitFor(() => expect(result.current.isReady).toBe(true))
  })

  it('subscribes to nothing without a registry', async () => {
    const { result } = renderHook(() => useContacts())
    await waitFor(() => expect(result.current.isReady).toBe(true))
    expect(result.current.contacts).toEqual([])
  })
})
