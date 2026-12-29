import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { FriendZone, type FriendSection } from '@/ui/screens/Contacts/FriendZone'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, o?: Record<string, unknown>) => (o ? `${key}:${JSON.stringify(o)}` : key) }),
}))

const base = (over: Partial<FriendSection>): FriendSection => ({
  state: 'none', canRequest: true, onRequest: vi.fn(), onReview: vi.fn(), onAct: vi.fn(), ...over,
})

describe('FriendZone', () => {
  it('offers to add a friend when none', async () => {
    const f = base({})
    render(<FriendZone friend={f} name="Bob" />)
    await userEvent.click(screen.getByRole('button', { name: /contacts.relation.add/ }))
    expect(f.onRequest).toHaveBeenCalledOnce()
  })

  it('shows nothing for a contact that cannot be a friend, nor for a friend', () => {
    const { container, rerender } = render(<FriendZone friend={base({ canRequest: false })} name="Bob" />)
    expect(container.firstChild).toBeNull()
    rerender(<FriendZone friend={base({ state: 'friend' })} name="Bob" />)
    expect(container.firstChild).toBeNull()
  })

  it('tells the time left of a sent request and cancels it', async () => {
    const f = base({ state: 'outgoing', expiresAt: Date.now() + 23 * 3_600_000 + 60_000 })
    render(<FriendZone friend={f} name="Bob" />)
    expect(screen.getByText(/sentLeftHours:\{"n":23\}/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /cancelRequest/ }))
    expect(f.onAct).toHaveBeenCalledWith('cancel')
  })

  it('counts hours within a day and days beyond it', () => {
    const H = 3_600_000
    const left = (ms: number) => {
      const { unmount } = render(<FriendZone friend={base({ state: 'outgoing', expiresAt: Date.now() + ms })} name="Bob" />)
      const text = document.body.textContent ?? ''
      unmount()
      return text
    }
    expect(left(23 * H + 59 * 60_000)).toContain('sentLeftHours:{"n":23}')
    expect(left(24 * H + 60_000)).toContain('sentLeftDays:{"n":2}')
    expect(left(7 * 24 * H - 1000)).toContain('sentLeftDays:{"n":7}')
    expect(left(30 * 60_000)).toContain('sentLeftMinutes:{"n":30}')
  })

  it('opens the review of a received request', async () => {
    const f = base({ state: 'incoming' })
    render(<FriendZone friend={f} name="Bob" />)
    expect(screen.getByText(/receivedFrom:\{"name":"Bob"\}/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /relation.review/ }))
    expect(f.onReview).toHaveBeenCalledOnce()
  })

  it('unblocks from the blocked zone', async () => {
    const f = base({ state: 'blocked' })
    render(<FriendZone friend={f} name="Bob" />)
    await userEvent.click(screen.getByRole('button', { name: /unblock/ }))
    expect(f.onAct).toHaveBeenCalledWith('unblock')
  })
})
