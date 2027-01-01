import { describe, it, expect, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { nip19 } from 'nostr-tools'

const PK = 'a'.repeat(64)
let contacts: { name: string; addresses: { value: string }[] }[] = []
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
vi.mock('@/ui/hooks/use-contacts', () => ({ useContacts: () => ({ contacts }) }))
vi.mock('@/ui/hooks/use-service-registry', () => ({ useServiceRegistry: () => ({ crypto: { encodeNpub: (pk: string) => nip19.npubEncode(pk) } }) }))

import { usePersonName } from '@/ui/hooks/use-person-name'

describe('usePersonName', () => {
  it('finds a contact saved under the npub or under an nprofile of the same key', () => {
    contacts = [{ name: 'ViaNprofile', addresses: [{ value: nip19.nprofileEncode({ pubkey: PK, relays: [] }) }] }]
    expect(renderHook(() => usePersonName()).result.current.known(PK)).toBe('ViaNprofile')
    contacts = [{ name: 'ViaNpub', addresses: [{ value: nip19.npubEncode(PK) }] }]
    expect(renderHook(() => usePersonName()).result.current.known(PK)).toBe('ViaNpub')
    contacts = [{ name: 'Other', addresses: [{ value: nip19.npubEncode('b'.repeat(64)) }] }]
    expect(renderHook(() => usePersonName()).result.current.known(PK)).toBeUndefined()
  })

  it('named is the address book name, except a name that is only the key', () => {
    contacts = [{ name: 'Alice', addresses: [{ value: nip19.npubEncode(PK) }] }]
    const { named } = renderHook(() => usePersonName()).result.current
    expect(named(PK)).toBe('Alice')
    expect(named(undefined)).toBeUndefined()
    expect(named('c'.repeat(64))).toBeUndefined()
    contacts = [{ name: 'npub1abcdef', addresses: [{ value: nip19.npubEncode(PK) }] }]
    expect(renderHook(() => usePersonName()).result.current.named(PK)).toBeUndefined()
  })
})
