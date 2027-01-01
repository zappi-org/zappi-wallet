import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

let needsAttention = false
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/ui/hooks/use-inbox', () => ({ useInbox: () => ({ active: [], history: [], needsAttention }) }))

import { InboxButton } from '@/ui/components/common/InboxButton'

describe('InboxButton', () => {
  it('has a plain name when nothing waits', () => {
    needsAttention = false
    render(<InboxButton onClick={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'inbox.openLabel' })).toBeTruthy()
  })

  it('says something waits when it does, and opens on tap', async () => {
    needsAttention = true
    const onClick = vi.fn()
    render(<InboxButton onClick={onClick} />)
    await userEvent.click(screen.getByRole('button', { name: 'inbox.openDot' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('shows the label beside the icon in chip form, and stays icon-only without it', () => {
    needsAttention = false
    const { rerender } = render(<InboxButton onClick={vi.fn()} />)
    expect(screen.queryByText('Inbox chip')).toBeNull()
    rerender(<InboxButton onClick={vi.fn()} label="Inbox chip" />)
    expect(screen.getByText('Inbox chip')).toBeTruthy()
  })

  it('still announces the dot in chip form', () => {
    needsAttention = true
    render(<InboxButton onClick={vi.fn()} label="Inbox chip" />)
    expect(screen.getByRole('button', { name: 'Inbox chip, inbox.dotNote' })).toBeTruthy()
  })

  it('the name of a chip contains its visible label', () => {
    needsAttention = false
    render(<InboxButton onClick={vi.fn()} label="Inbox chip" />)
    expect(screen.getByRole('button', { name: 'Inbox chip' })).toBeTruthy()
  })
})
