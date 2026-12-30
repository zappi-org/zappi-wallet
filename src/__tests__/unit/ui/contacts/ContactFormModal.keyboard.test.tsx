import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

import { ContactFormModal } from '@/ui/screens/Contacts/ContactFormModal'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/ui/hooks/use-service-registry', () => ({
  useServiceRegistry: () => ({ addressResolver: { resolve: vi.fn() } }),
}))
vi.mock('@/ui/screens/Contacts/AddContactSheets', () => ({ AddContactSheet: () => null }))
vi.mock('@/ui/hooks/use-keyboard-inset', () => ({ useKeyboardInset: () => 300 }))
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({ bottomOffset, children }: { bottomOffset?: number; children: ReactNode }) => (
    <div data-testid="sheet" data-offset={bottomOffset}>{children}</div>
  ),
}))

describe('ContactFormModal keyboard', () => {
  it('lifts the sheet by the keyboard height so the keyboard stays below it', () => {
    render(<ContactFormModal isOpen onSave={vi.fn()} kindOf={() => 'lnurl'} onClose={vi.fn()} />)
    expect(screen.getByTestId('sheet').dataset.offset).toBe('300')
  })
})
