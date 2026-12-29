import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { ContactNameRow } from '@/ui/screens/Contacts/ContactNameRow'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

// The menu's motion values are read from the props it hands to motion; the animation itself is not run.
let reduceMotion = false
vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useReducedMotion: () => reduceMotion,
  motion: {
    div: ({ initial, animate, exit, style, children, ...rest }: Record<string, unknown> & { children: React.ReactNode }) => (
      <div data-initial={JSON.stringify(initial)} data-animate={JSON.stringify(animate)} data-exit={JSON.stringify(exit)} data-origin={(style as { transformOrigin?: string })?.transformOrigin} {...(rest as object)}>{children}</div>
    ),
  },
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

  it('opens from the button corner in 150ms with a fade and scale, closes in 100ms with a fade only', async () => {
    const user = userEvent.setup()
    render(<Harness initial="Bob" friend />)
    await user.click(screen.getByRole('button', { name: 'contacts.relation.moreActions' }))
    const menu = screen.getByRole('menu')
    expect(menu.dataset.origin).toBe('top right')
    expect(JSON.parse(menu.dataset.initial!)).toEqual({ opacity: 0, scale: 0.95 })
    expect(JSON.parse(menu.dataset.animate!)).toEqual({ opacity: 1, scale: 1, transition: { duration: 0.15, ease: [0.2, 0, 0, 1] } })
    const exit = JSON.parse(menu.dataset.exit!)
    expect(exit.opacity).toBe(0)
    expect(exit.transition).toEqual({ duration: 0.1 })
    expect(exit).not.toHaveProperty('scale')
  })

  it('drops the scale under reduced motion', async () => {
    reduceMotion = true
    try {
      const user = userEvent.setup()
      render(<Harness initial="Bob" friend />)
      await user.click(screen.getByRole('button', { name: 'contacts.relation.moreActions' }))
      expect(JSON.parse(screen.getByRole('menu').dataset.initial!)).toEqual({ opacity: 0, scale: 1 })
    } finally { reduceMotion = false }
  })

  it('returns focus to the button when the menu closes', async () => {
    const user = userEvent.setup()
    render(<Harness initial="Bob" friend />)
    const trigger = screen.getByRole('button', { name: 'contacts.relation.moreActions' })
    await user.click(trigger)
    await user.click(screen.getAllByRole('menuitem')[2])
    expect(document.activeElement).toBe(trigger)
  })

  it('enters edit mode from the friend menu', async () => {
    const user = userEvent.setup()
    render(<Harness initial="Bob" friend />)
    await user.click(screen.getByRole('button', { name: 'contacts.relation.moreActions' }))
    await user.click(screen.getByRole('menuitem', { name: 'contacts.relation.editName' }))
    expect(screen.getByRole('textbox')).toBeTruthy()
  })
})

describe('ContactNameRow edit transition (frame 24)', () => {
  const moving = (el: Element | null) => JSON.parse((el as HTMLElement).dataset.animate!)
  const underline = (c: HTMLElement) => c.querySelector('[aria-hidden="true"][data-animate]') as HTMLElement
  const wrapperOf = (name: string) => screen.getByRole('button', { name }).closest('[data-animate]') as HTMLElement

  it('grows the underline from the left in 150ms and takes 100ms to leave', async () => {
    const user = userEvent.setup()
    const { container } = render(<Harness initial="Bob" />)
    expect(underline(container).dataset.origin).toBe('left')
    expect(moving(underline(container))).toEqual({ scaleX: 0, opacity: 1, transition: { duration: 0.1, ease: [0.2, 0, 0, 1] } })
    await user.click(screen.getByRole('button', { name: 'contacts.relation.editName' }))
    expect(moving(underline(container))).toEqual({ scaleX: 1, opacity: 1, transition: { duration: 0.15, ease: [0.2, 0, 0, 1] } })
  })

  it('brings ✕ ✓ in over 120ms sliding 4px, ✓ 30ms later, and fades the pencil in 80ms', async () => {
    const user = userEvent.setup()
    render(<Harness initial="Bob" />)
    const pencil = wrapperOf('contacts.relation.editName')
    expect(JSON.parse(pencil.dataset.exit!)).toEqual({ opacity: 0, transition: { duration: 0.08 } })
    await user.click(screen.getByRole('button', { name: 'contacts.relation.editName' }))
    const cancel = wrapperOf('common.cancel')
    const confirm = wrapperOf('contacts.relation.nameConfirm')
    expect(JSON.parse(cancel.dataset.initial!)).toEqual({ opacity: 0, x: 4 })
    expect(moving(cancel).transition).toMatchObject({ duration: 0.12, delay: 0 })
    expect(moving(confirm).transition).toMatchObject({ duration: 0.12, delay: 0.03 })
    // both leave together, as one group, so the slot never changes size
    expect(cancel.parentElement).toBe(confirm.parentElement)
    expect(JSON.parse(cancel.parentElement!.dataset.exit!).transition).toEqual({ duration: 0.1 })
  })

  it('turns the label brand while editing', async () => {
    const user = userEvent.setup()
    render(<Harness initial="Bob" />)
    const label = () => screen.getByText('contacts.name').closest('p')!
    expect(label().className).toContain('text-foreground-muted')
    await user.click(screen.getByRole('button', { name: 'contacts.relation.editName' }))
    expect(label().className).toContain('text-brand')
    expect(label().className).toContain('duration-[120ms]')
  })

  it('focuses the input with the whole name selected', async () => {
    const user = userEvent.setup()
    render(<Harness initial="Bob Smith" />)
    await user.click(screen.getByRole('button', { name: 'contacts.relation.editName' }))
    const input = screen.getByRole('textbox') as HTMLInputElement
    expect(document.activeElement).toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 9])
  })

  it('drops the scale and the slide under reduced motion and keeps the fades', async () => {
    reduceMotion = true
    try {
      const user = userEvent.setup()
      const { container } = render(<Harness initial="Bob" />)
      expect(moving(underline(container))).toMatchObject({ scaleX: 1, opacity: 0 })
      await user.click(screen.getByRole('button', { name: 'contacts.relation.editName' }))
      expect(moving(underline(container))).toMatchObject({ scaleX: 1, opacity: 1 })
      expect(JSON.parse(wrapperOf('common.cancel').dataset.initial!)).toEqual({ opacity: 0, x: 0 })
    } finally { reduceMotion = false }
  })

  it('keeps the friend\'s name above its label line and swaps the line to the name label', async () => {
    const user = userEvent.setup()
    render(<Harness initial="Bob" friend />)
    expect(screen.getByText('contacts.relation.mutual')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'contacts.relation.moreActions' }))
    await user.click(screen.getByRole('menuitem', { name: /editName/ }))
    expect(screen.queryByText('contacts.relation.mutual')).toBeNull()
    const input = screen.getByRole('textbox')
    const label = screen.getByText('contacts.name')
    expect(input.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
