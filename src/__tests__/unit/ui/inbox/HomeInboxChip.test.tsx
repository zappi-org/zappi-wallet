import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { InboxItem } from '@/ui/hooks/use-inbox'

let items: InboxItem[] = []
let needsAttention = false
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, o?: Record<string, unknown>) => (o ? `${key}:${Object.values(o).join(',')}` : key) }),
}))
vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
  useReducedMotion: () => false,
  motion: { div: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div> },
}))
vi.mock('@/ui/hooks/use-inbox', () => ({ useInbox: () => ({ active: items, history: [], needsAttention }) }))
vi.mock('@/ui/hooks/use-person-name', () => ({
  usePersonName: () => ({ known: (pk: string) => ({ alice: 'Alice', stranger: 'npub1abc' } as Record<string, string>)[pk], whoIs: (pk: string) => pk }),
}))
vi.mock('@/utils/format', () => ({ useFormatSats: () => (n: number) => `₿${n}` }))
vi.mock('@/ui/components/wallet/SwapOutStatusPill', () => ({
  PILL_SHADOW: 'none',
  SwapOutStatusPill: ({ tail }: { tail: ReactNode }) => <div><button type="button">swap-chip</button>{tail}</div>,
}))

import { HomeInboxChip } from '@/ui/components/wallet/HomeInboxChip'

const NOW = 1_700_000_000_000
const req = (id: string, expiresIn: number, age = 0): InboxItem => ({
  kind: 'request', id: `q:${id}`, at: NOW - age, leftMs: expiresIn,
  request: { id, requestId: id, from: 'alice', creq: 'c', amount: 2000, unit: 'sat', mints: [], sentAt: 0, receivedAt: NOW - age, expiresAt: NOW + expiresIn, status: 'pending' },
})
const friend = (age = 0): InboxItem => ({ kind: 'friend', id: 'f:alice', at: NOW - age, relation: { pubkey: 'alice', state: 'incoming', version: 1, changeId: 'c', closedAt: 0, source: 'local', receivedAt: NOW - age } })
const token = (id: string, sender: string | undefined, age = 0, held = false): InboxItem => ({
  kind: 'token', id: `t:${id}`, at: NOW - age,
  review: { externalId: id, token: { type: 'cashu-token', token: id, amount: { value: 5000n, unit: 'sat' }, mintUrl: 'https://m' }, queuedAt: NOW - age, senderPubkey: sender, source: 'gift-wrap', ...(held && { held }) },
})
const swapProps = { payout: { id: 's' } as never, onOpen: vi.fn() }

function setup(swap: typeof swapProps | null = null) {
  const props = { swap, onOpenInbox: vi.fn(), onOpenRequest: vi.fn(), onOpenToken: vi.fn() }
  render(<HomeInboxChip {...props} />)
  return props
}

describe('HomeInboxChip', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(NOW)
    items = []
    needsAttention = false
  })
  afterEach(() => { vi.useRealTimers() })

  it('with nothing waiting it is the inbox icon alone, no phrase and no number', () => {
    const p = setup()
    expect(screen.queryByText(/inbox.chip/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'inbox.openLabel' }))
    expect(p.onOpenInbox).toHaveBeenCalledTimes(1)
  })

  it('a request that just arrived is in words; the phrase opens it, the icon opens the inbox', () => {
    items = [req('r1', 3600_000)]
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: 'inbox.chip.request:Alice,₿2000' }))
    expect(p.onOpenRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }))
    fireEvent.click(screen.getByRole('button', { name: 'inbox.openLabel' }))
    expect(p.onOpenInbox).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /inbox.chip.all/ })).toBeNull()
  })

  it('announces the phrase in a status region', () => {
    items = [req('r1', 3600_000)]
    setup()
    expect(screen.getByRole('status').textContent).toBe('inbox.chip.request:Alice,₿2000')
  })

  it('folds into the icon 8 seconds after it arrived, leaving the dot', () => {
    items = [req('r1', 3600_000)]
    needsAttention = true
    setup()
    expect(screen.getByText('inbox.chip.request:Alice,₿2000', { selector: 'button' })).toBeTruthy()
    act(() => { vi.advanceTimersByTime(8100) })
    expect(screen.queryByRole('button', { name: /inbox.chip.request/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'inbox.openDot' })).toBeTruthy()
  })

  it('a request that has been waiting longer than that is never in words', () => {
    items = [req('r1', 3600_000, 9000)]
    setup()
    expect(screen.queryByRole('button', { name: /inbox.chip.request/ })).toBeNull()
  })

  it('with several, the one that ends soonest is in words and the number counts them all and opens the inbox', () => {
    items = [req('late', 7200_000), req('soon', 3600_000), friend(), token('t1', 'stranger')]
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: 'inbox.chip.request:Alice,₿2000' }))
    expect(p.onOpenRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 'soon' }))
    const badge = screen.getByRole('button', { name: 'inbox.chip.all:4' })
    expect(badge.textContent).toBe('4')
    fireEvent.click(badge)
    expect(p.onOpenInbox).toHaveBeenCalledTimes(1)
  })

  it('a request comes before a swap, a swap before a friend request, a friend request before a token', () => {
    items = [friend(), token('t1', undefined)]
    const withSwap = render(<HomeInboxChip swap={swapProps} onOpenInbox={vi.fn()} onOpenRequest={vi.fn()} onOpenToken={vi.fn()} />)
    expect(screen.getByText('swap-chip')).toBeTruthy()
    withSwap.unmount()

    setup()
    expect(screen.getByRole('button', { name: 'inbox.chip.friend:Alice' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /inbox.chip.token/ })).toBeNull()
  })

  it('a swap is led by a request when both wait', () => {
    items = [req('r1', 3600_000)]
    render(<HomeInboxChip swap={swapProps} onOpenInbox={vi.fn()} onOpenRequest={vi.fn()} onOpenToken={vi.fn()} />)
    expect(screen.queryByText('swap-chip')).toBeNull()
    expect(screen.getByRole('button', { name: /inbox.chip.request/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'inbox.chip.all:2' })).toBeTruthy()
  })

  it('a swap never folds', () => {
    render(<HomeInboxChip swap={swapProps} onOpenInbox={vi.fn()} onOpenRequest={vi.fn()} onOpenToken={vi.fn()} />)
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(screen.getByText('swap-chip')).toBeTruthy()
  })

  it('a friend request opens the inbox', () => {
    items = [friend()]
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: 'inbox.chip.friend:Alice' }))
    expect(p.onOpenInbox).toHaveBeenCalledTimes(1)
  })

  it('one token from someone unknown: "sender unknown, amount arrived"; a saved friend is named; it opens that token', () => {
    items = [token('t1', 'stranger')]
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: 'inbox.chip.token:inbox.chip.senderUnknown,₿5000' }))
    expect(p.onOpenToken).toHaveBeenCalledWith(expect.objectContaining({ externalId: 't1' }))
  })

  it('a friend\'s token (from a new mint) carries the friend\'s name', () => {
    items = [token('t1', 'alice')]
    setup()
    expect(screen.getByRole('button', { name: 'inbox.chip.token:Alice,₿5000' })).toBeTruthy()
  })

  it('several from the same sender are one phrase with a count, and open the newest', () => {
    items = [token('old', 'stranger', 1000), token('new', 'stranger', 10), token('mid', 'stranger', 500)]
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: 'inbox.chip.tokens:inbox.chip.senderUnknown,3' }))
    expect(p.onOpenToken).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'new' }))
    expect(screen.getByRole('button', { name: 'inbox.chip.all:3' })).toBeTruthy()
  })

  it('a kept token is not waiting for an answer: no phrase, no count', () => {
    items = [token('kept', 'stranger', 0, true)]
    setup()
    expect(screen.queryByRole('button', { name: /inbox.chip/ })).toBeNull()
  })

  it('a token folds after 8 seconds like the others', () => {
    items = [token('t1', 'stranger')]
    setup()
    act(() => { vi.advanceTimersByTime(8100) })
    expect(screen.queryByRole('button', { name: /inbox.chip.token/ })).toBeNull()
  })

  it('every zone reaches 44px: the 36px chips carry an invisible extension', () => {
    items = [req('a', 1000), friend()]
    setup()
    expect(screen.getByRole('button', { name: /inbox.chip.request/ }).className).toContain('before:-inset-y-1')
    expect(screen.getByRole('button', { name: 'inbox.chip.all:2' }).className).toContain('before:-inset-2.5')
    expect(screen.getByRole('button', { name: /inbox.open/ }).className).toContain('before:-inset-1')
  })
})
