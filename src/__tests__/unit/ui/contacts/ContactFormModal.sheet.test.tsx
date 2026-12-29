import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, type ReactNode } from 'react'

import { ContactFormModal } from '@/ui/screens/Contacts/ContactFormModal'
import type { ContactListItem as Contact } from '@/ui/hooks/use-contacts'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@/ui/hooks/use-service-registry', () => ({
  useServiceRegistry: () => ({ addressResolver: { resolve: vi.fn() } }),
}))
vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
  useReducedMotion: () => false,
  motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> },
}))
vi.mock('@/ui/screens/Contacts/AddContactSheets', () => ({ AddContactSheet: () => null }))

// The sheet reports when it is torn down: tearing it down is what cuts its exit animation short.
const lifecycle = { mounted: 0, unmounted: 0 }
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) => {
    useEffect(() => { lifecycle.mounted++; return () => { lifecycle.unmounted++ } }, [])
    return isOpen ? <div data-testid="sheet">{children}</div> : null
  },
}))

const bob = { id: 'c1', name: 'Bob', addresses: [{ value: 'bob@getalby.com', type: 'lightning' }] } as unknown as Contact
const base = { onSave: vi.fn(), kindOf: () => 'lnurl' as const, onClose: vi.fn() }

describe('ContactFormModal sheet', () => {
  beforeEach(() => { lifecycle.mounted = 0; lifecycle.unmounted = 0 })

  it('keeps the sheet mounted when it closes, so the exit animation can play', () => {
    const { rerender } = render(<ContactFormModal {...base} isOpen contact={bob} />)
    // the screen closes the form and clears the contact in the same update
    rerender(<ContactFormModal {...base} isOpen={false} contact={null} />)
    expect(lifecycle.unmounted).toBe(0)
    expect(screen.queryByTestId('sheet')).toBeNull()
  })

  it('starts from the contact again each time it opens', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<ContactFormModal {...base} isOpen contact={bob} />)
    await user.click(screen.getByRole('button', { name: 'contacts.relation.editName' }))
    await user.type(screen.getByRole('textbox'), 'zzz')
    rerender(<ContactFormModal {...base} isOpen={false} contact={bob} />)
    rerender(<ContactFormModal {...base} isOpen contact={bob} />)
    expect(screen.getByText('Bob')).toBeTruthy()
    expect(screen.queryByText('Bobzzz')).toBeNull()
  })
})
