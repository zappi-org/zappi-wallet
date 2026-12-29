import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'

import { ContactFormModal } from '@/ui/screens/Contacts/ContactFormModal'
import type { ContactListItem as Contact } from '@/ui/hooks/use-contacts'

const resolve = vi.fn()
let sheet: { onValue: (v: string) => Promise<unknown> | unknown } | undefined

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/ui/hooks/use-service-registry', () => ({ useServiceRegistry: () => ({ addressResolver: { resolve } }) }))
vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
  useReducedMotion: () => false,
  motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> },
}))
vi.mock('@/ui/screens/Contacts/AddContactSheets', () => ({ AddContactSheet: (props: typeof sheet) => { sheet = props; return null } }))
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) => (isOpen ? <div>{children}</div> : null),
}))

const bob = {
  id: 'c1', name: 'Bob', address: 'bob@zappi.space', addressType: 'lightning',
  addresses: [
    { id: 'a1', value: 'bob@zappi.space', type: 'nip05' },
    { id: 'a2', value: 'bob@getalby.com', type: 'nip05' },
  ],
  defaultAddressId: 'a1', createdAt: 1, updatedAt: 1,
} as unknown as Contact

const props = () => ({
  isOpen: true, onClose: vi.fn(), onSave: vi.fn(), contact: bob,
  kindOf: (v: string) => (v.endsWith('@zappi.space') ? ('nip05' as const) : ('lnurl' as const)),
  pubkeyOf: (values: string[]) => (values.includes('bob@zappi.space') ? 'BOB' : undefined),
  onAddAsNewContact: vi.fn(),
})

beforeEach(() => { resolve.mockReset(); sheet = undefined })

describe('default address in the edit form (Z3, Z4)', () => {
  it('marks the default address and saves it as it is', async () => {
    const p = props()
    render(<ContactFormModal {...p} />)
    expect(screen.getByRole('button', { name: 'contacts.defaultClear' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'common.save' }))
    expect(p.onSave).toHaveBeenCalledWith({ name: 'Bob', addresses: ['bob@zappi.space', 'bob@getalby.com'], defaultAddress: 'bob@zappi.space' })
  })

  it('clears it on a tap, says so, and saves none', async () => {
    const p = props()
    render(<ContactFormModal {...p} />)
    expect(screen.queryByText('contacts.defaultCleared')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'contacts.defaultClear' }))
    expect(screen.queryByRole('button', { name: 'contacts.defaultClear' })).toBeNull()
    expect(screen.getByText('contacts.defaultCleared')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'common.save' }))
    expect(p.onSave).toHaveBeenCalledWith(expect.objectContaining({ defaultAddress: null }))
  })

  it('drops the default when its address is removed', async () => {
    const p = props()
    render(<ContactFormModal {...p} />)
    await userEvent.click(screen.getAllByRole('button', { name: 'common.delete' })[0])
    await userEvent.click(screen.getByRole('button', { name: 'common.save' }))
    expect(p.onSave).toHaveBeenCalledWith({ name: 'Bob', addresses: ['bob@getalby.com'], defaultAddress: null })
  })
})

describe('an address of someone else (Z5)', () => {
  it('is refused with a way to start a contact of its own', async () => {
    const p = props()
    render(<ContactFormModal {...p} />)
    resolve.mockResolvedValue({ pubkey: 'JIA', capabilities: {} })

    let answer: unknown
    await act(async () => { answer = await sheet!.onValue('jia@zappi.space') })

    expect(answer).toMatchObject({ title: 'contacts.otherPerson', body: 'contacts.otherPersonBody', action: { label: 'contacts.otherPersonAction' } })
    ;(answer as { action: { run: () => void } }).action.run()
    expect(p.onAddAsNewContact).toHaveBeenCalledWith('jia@zappi.space')
    expect(screen.queryByText('jia@zappi.space')).toBeNull()
  })

  it('is taken when it names the same person', async () => {
    render(<ContactFormModal {...props()} />)
    resolve.mockResolvedValue({ pubkey: 'BOB', capabilities: {} })

    let answer: unknown
    await act(async () => { answer = await sheet!.onValue('bob2@zappi.space') })

    expect(answer).toBeUndefined()
    expect(screen.getByText('bob2@zappi.space')).toBeTruthy()
  })

  it('is taken when it names nobody on Nostr (an LNURL address)', async () => {
    render(<ContactFormModal {...props()} />)
    resolve.mockResolvedValue({ capabilities: {} })

    let answer: unknown
    await act(async () => { answer = await sheet!.onValue('bob@strike.me') })

    expect(answer).toBeUndefined()
    expect(screen.getByText('bob@strike.me')).toBeTruthy()
  })
})

describe('the contact changes while the form is open (a new contact from an address of someone else)', () => {
  it('starts afresh for the new contact, without the old default or addresses', () => {
    const { rerender } = render(<ContactFormModal {...props()} />)
    expect(screen.getByText('bob@zappi.space')).toBeTruthy()
    rerender(<ContactFormModal {...props()} contact={null} initialAddress="jia@zappi.space" />)
    expect(screen.queryByText('bob@getalby.com')).toBeNull()
    expect(screen.queryByRole('button', { name: 'contacts.defaultClear' })).toBeNull()
  })
})

describe('an address given before the form', () => {
  it('joins the list once, and stays removed when the list changes or the parent renders again', async () => {
    resolve.mockResolvedValue({ capabilities: { directToken: { mints: ['m'], dmRelays: ['r'] } } })
    const p = { ...props(), contact: null, pubkeyOf: () => undefined }
    const { rerender } = render(<ContactFormModal {...p} initialAddress="bob@strike.me" />)
    await waitFor(() => expect(screen.getByText('bob@strike.me')).toBeTruthy())

    await userEvent.click(screen.getByRole('button', { name: 'common.delete' }))
    expect(screen.queryByText('bob@strike.me')).toBeNull()
    // the parent renders again with new inline callbacks
    rerender(<ContactFormModal {...p} pubkeyOf={() => undefined} onAddAsNewContact={vi.fn()} initialAddress="bob@strike.me" />)
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    expect(screen.queryByText('bob@strike.me')).toBeNull()
  })

  it('starts over with the new address when the form is restarted', async () => {
    resolve.mockResolvedValue({ capabilities: {} })
    const p = { ...props(), contact: null, pubkeyOf: () => undefined }
    const { rerender } = render(<ContactFormModal {...p} initialAddress="a@strike.me" restartKey={0} />)
    await waitFor(() => expect(screen.getByText('a@strike.me')).toBeTruthy())
    rerender(<ContactFormModal {...p} initialAddress="b@strike.me" restartKey={1} />)
    await waitFor(() => expect(screen.getByText('b@strike.me')).toBeTruthy())
    expect(screen.queryByText('a@strike.me')).toBeNull()
  })
})

describe('the person of a contact that is not saved yet', () => {
  it('is found by looking up its NIP-05 name, so another person is still turned away', async () => {
    const p = { ...props(), contact: null, pubkeyOf: () => undefined }
    render(<ContactFormModal {...p} />)
    resolve.mockImplementation(async (a: string) => ({ pubkey: a.startsWith('alice') ? 'ALICE' : 'JIA', capabilities: {} }))

    await act(async () => { await sheet!.onValue('alice@zappi.space') })
    let answer: unknown
    await act(async () => { answer = await sheet!.onValue('jia@zappi.space') })

    expect(answer).toMatchObject({ title: 'contacts.otherPerson' })
  })
})
