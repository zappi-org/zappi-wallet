import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'

import { SendRouteSheet, type RouteSheetTarget } from '@/ui/screens/Contacts/SendRouteSheet'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, o?: Record<string, unknown>) => (o?.name ? `${key}:${o.name}` : key) }),
}))
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) => (isOpen ? <div>{children}</div> : null),
}))

const target = (over: Partial<RouteSheetTarget> = {}): RouteSheetTarget => ({
  name: 'Bob',
  selectedId: 'a1',
  sameKind: false,
  rows: [
    { id: 'a1', title: 'bob@zappi.space', hint: 'arrives now', kind: 'zappi', disabled: false },
    { id: 'a2', title: 'bob@getalby.com', hint: 'lightning', kind: 'lnurl', disabled: false },
    { id: 'a3', title: 'bob@strike.me', hint: 'lightning', kind: 'lnurl', disabled: false },
  ],
  ...over,
})

describe('SendRouteSheet', () => {
  it('starts with the preselected row and sends it on Next', async () => {
    const onNext = vi.fn()
    render(<SendRouteSheet target={target()} onNext={onNext} onClose={vi.fn()} />)
    expect(screen.getByRole('radio', { name: /bob@zappi.space/ }).getAttribute('aria-checked')).toBe('true')
    await userEvent.click(screen.getByRole('button', { name: 'contacts.send.next' }))
    expect(onNext).toHaveBeenCalledWith('a1', false)
  })

  it('sends the chosen row and the "remember" choice', async () => {
    const onNext = vi.fn()
    render(<SendRouteSheet target={target()} onNext={onNext} onClose={vi.fn()} />)
    await userEvent.click(screen.getByRole('radio', { name: /bob@strike.me/ }))
    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: 'contacts.send.next' }))
    expect(onNext).toHaveBeenCalledWith('a3', true)
  })

  it('cannot choose a disabled row', async () => {
    const onNext = vi.fn()
    const rows = target().rows.map((r) => (r.id === 'a1' ? { ...r, disabled: true } : r))
    render(<SendRouteSheet target={target({ rows, selectedId: 'a2' })} onNext={onNext} onClose={vi.fn()} />)
    await userEvent.click(screen.getByRole('radio', { name: /bob@zappi.space/ }))
    await userEvent.click(screen.getByRole('button', { name: 'contacts.send.next' }))
    expect(onNext).toHaveBeenCalledWith('a2', false)
  })

  it('asks for the way, or for the address when every row is the same kind', () => {
    const { rerender } = render(<SendRouteSheet target={target()} onNext={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByText('contacts.send.askTitle:Bob')).toBeTruthy()
    expect(screen.getByText('contacts.send.rememberMethod')).toBeTruthy()
    rerender(<SendRouteSheet target={target({ sameKind: true })} onNext={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByText('contacts.send.askAddressTitle:Bob')).toBeTruthy()
    expect(screen.getByText('contacts.send.rememberDefault:Bob')).toBeTruthy()
  })
})
