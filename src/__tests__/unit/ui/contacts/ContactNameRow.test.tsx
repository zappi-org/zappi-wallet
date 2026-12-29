import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { ContactNameRow } from '@/ui/screens/Contacts/ContactNameRow'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function Harness({ initial, startEditing = false, friend = false, onUnfriend = vi.fn(), onBlock = vi.fn() }: {
  initial: string; startEditing?: boolean; friend?: boolean; onUnfriend?: () => void; onBlock?: () => void
}) {
  const [name, setName] = useState(initial)
  return (
    <ContactNameRow
      name={name}
      onNameChange={setName}
      maxLength={30}
      startEditing={startEditing}
      friendMenu={friend ? { onUnfriend, onBlock } : undefined}
    />
  )
}

describe('ContactNameRow', () => {
  it('edits in place and keeps the change on confirm', async () => {
    const user = userEvent.setup()
    render(<Harness initial="Bob" />)
    await user.click(screen.getByRole('button', { name: 'contacts.relation.editName' }))
    const input = screen.getByRole('textbox')
    await user.clear(input)
    await user.type(input, 'Robert')
    await user.click(screen.getByRole('button', { name: 'contacts.relation.nameConfirm' }))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByText('Robert')).toBeTruthy()
  })

  it('restores the earlier name on cancel', async () => {
    const user = userEvent.setup()
    render(<Harness initial="Bob" />)
    await user.click(screen.getByRole('button', { name: 'contacts.relation.editName' }))
    await user.type(screen.getByRole('textbox'), 'xyz')
    await user.click(screen.getByRole('button', { name: 'common.cancel' }))
    expect(screen.getByText('Bob')).toBeTruthy()
  })

  it('cannot confirm an empty name', async () => {
    const user = userEvent.setup()
    render(<Harness initial="" startEditing />)
    expect((screen.getByRole('button', { name: 'contacts.relation.nameConfirm' }) as HTMLButtonElement).disabled).toBe(true)
    await user.type(screen.getByRole('textbox'), 'A')
    expect((screen.getByRole('button', { name: 'contacts.relation.nameConfirm' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('opens the friend menu with aria state, moves with the arrow keys and closes on Escape', async () => {
    const user = userEvent.setup()
    const onUnfriend = vi.fn()
    render(<Harness initial="Bob" friend onUnfriend={onUnfriend} />)
    const trigger = screen.getByRole('button', { name: 'contacts.relation.moreActions' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    await user.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const items = screen.getAllByRole('menuitem')
    expect(items).toHaveLength(3)
    expect(document.activeElement).toBe(items[0])
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(items[1])
    await user.keyboard('{Enter}')
    expect(onUnfriend).toHaveBeenCalledOnce()
    await user.click(trigger)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('enters edit mode from the friend menu', async () => {
    const user = userEvent.setup()
    render(<Harness initial="Bob" friend />)
    await user.click(screen.getByRole('button', { name: 'contacts.relation.moreActions' }))
    await user.click(screen.getByRole('menuitem', { name: 'contacts.relation.editName' }))
    expect(screen.getByRole('textbox')).toBeTruthy()
  })
})
