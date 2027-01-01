import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { forwardRef, type ReactNode } from 'react'
import type { InboxItem } from '@/ui/hooks/use-inbox'

let items: InboxItem[] = []
let needsAttention = false
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en' }, t: (key: string, o?: Record<string, unknown>) => (o ? `${key}:${Object.values(o).join(',')}` : key) }),
}))
vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
  useReducedMotion: () => false,
  motion: {
    div: forwardRef<HTMLDivElement, { children: ReactNode; className?: string; role?: string; onClick?: () => void; 'aria-label'?: string; 'data-testid'?: string }>(
      ({ children, className, role, onClick, ...rest }, ref) => (
        <div ref={ref} className={className} role={role} onClick={onClick} aria-label={rest['aria-label']} data-testid={rest['data-testid']}>{children}</div>
      ),
    ),
  },
}))
vi.mock('@/ui/hooks/use-inbox', () => ({ useInbox: () => ({ active: items, history: [], needsAttention }) }))
vi.mock('@/ui/hooks/use-person-name', () => ({
  usePersonName: () => {
    const known = (pk?: string) => (pk ? ({ alice: 'Alice', stranger: 'npub1abc' } as Record<string, string>)[pk] : undefined)
    return { known, named: (pk?: string) => { const n = known(pk); return n && !n.startsWith('npub1') ? n : undefined }, whoIs: (pk: string) => pk }
  },
}))
let settled: ((e: unknown) => void) | undefined
const answer = vi.fn((..._a: unknown[]) => Promise.resolve(true))
vi.mock('@/ui/hooks/use-service-registry', () => ({
  useServiceRegistry: () => ({
    crypto: { encodeNpub: (pk: string) => `npub1${pk}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` },
    eventBus: { on: (_t: string, h: (e: unknown) => void) => { settled = h; return () => { settled = undefined } } },
  }),
}))
vi.mock('@/store', () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ settings: { mints: ['https://m'] } }) }))
vi.mock('@/ui/hooks/use-answer-friend-request', () => ({ useAnswerFriendRequest: () => ({ answer, locked: () => false }) }))
vi.mock('@/utils/format', () => ({ useFormatSats: () => (n: number) => `₿${n}` }))
vi.mock('@/ui/components/wallet/SwapOutStatusPill', () => ({
  PILL_SHADOW: 'none',
  CARD_SHADOW: 'none',
  SwapOutStatusPill: ({ tail }: { tail: ReactNode }) => <div><button type="button">swap-chip</button>{tail}</div>,
}))

import { HomeInboxChip } from '@/ui/components/wallet/HomeInboxChip'
import { setAppOpenedAt } from '@/ui/utils/app-opened-at'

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
  const props = { swap, onOpenInbox: vi.fn(), onOpenRequest: vi.fn(), onPayRequest: vi.fn(), onOpenToken: vi.fn(), onReceiveToken: vi.fn(() => Promise.resolve()), onDeleteRequest: vi.fn(() => Promise.resolve()) }
  render(<HomeInboxChip {...props} />)
  return props
}

describe('HomeInboxChip', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(NOW)
    items = []
    needsAttention = false
    answer.mockClear()
    setAppOpenedAt(NOW - 60_000) // the app opened a minute ago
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
    expect(p.onOpenRequest).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'inbox.openLabel' }))
    expect(p.onOpenInbox).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /inbox.chip.all/ })).toBeNull()
  })

  it('the icon has its dot as soon as the alert arrives, but not next to the number', () => {
    items = [req('r1', 3600_000)]
    needsAttention = true
    setup()
    expect(screen.getByRole('button', { name: 'inbox.openDot' })).toBeTruthy()
    cleanup()
    items = [req('r1', 3600_000), friend()]
    setup()
    expect(screen.getByRole('button', { name: 'inbox.chip.all:2' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'inbox.openDot' })).toBeNull()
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

  it('at app open the newest waiting alert is in words once, then folds; older ones stay folded', () => {
    setAppOpenedAt(0)
    items = [req('old', 3600_000, 90_000), req('new', 3600_000, 20_000)]
    setup()
    expect(screen.getAllByRole('button', { name: /inbox.chip.request/ })).toHaveLength(1)
    act(() => { vi.advanceTimersByTime(8100) })
    expect(screen.queryByRole('button', { name: /inbox.chip.request/ })).toBeNull()
  })

  it('the app-open look counts from when the chip first appears, however long unlocking took, and not again on a return to Home', () => {
    setAppOpenedAt(0)
    vi.setSystemTime(NOW + 600_000) // ten minutes after the code loaded
    items = [req('a', 3600_000, 20_000)]
    const first = render(<HomeInboxChip swap={null} onOpenInbox={vi.fn()} onOpenRequest={vi.fn()} onPayRequest={vi.fn()} onOpenToken={vi.fn()} onReceiveToken={vi.fn()} onDeleteRequest={vi.fn()} />)
    expect(screen.getAllByRole('button', { name: /inbox.chip.request/ })).toHaveLength(1)
    first.unmount()
    act(() => { vi.advanceTimersByTime(9000) })
    render(<HomeInboxChip swap={null} onOpenInbox={vi.fn()} onOpenRequest={vi.fn()} onPayRequest={vi.fn()} onOpenToken={vi.fn()} onReceiveToken={vi.fn()} onDeleteRequest={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /inbox.chip.request/ })).toBeNull()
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
    fireEvent.click(screen.getByRole('button', { name: 'inbox.request.pay' }))
    expect(p.onPayRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 'soon' }))
    const badge = screen.getByRole('button', { name: 'inbox.chip.all:4' })
    expect(badge.textContent).toBe('4')
    fireEvent.click(badge)
    expect(p.onOpenInbox).toHaveBeenCalledTimes(1)
  })

  it('a request comes before a swap, a swap before a friend request, a friend request before a token', () => {
    items = [friend(), token('t1', undefined)]
    const withSwap = render(<HomeInboxChip swap={swapProps} onOpenInbox={vi.fn()} onOpenRequest={vi.fn()} onPayRequest={vi.fn()} onOpenToken={vi.fn()} onReceiveToken={vi.fn()} onDeleteRequest={vi.fn()} />)
    expect(screen.getByText('swap-chip')).toBeTruthy()
    withSwap.unmount()

    setup()
    expect(screen.getByRole('button', { name: 'inbox.chip.friend:Alice' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /inbox.chip.token/ })).toBeNull()
  })

  it('a swap is led by a request when both wait', () => {
    items = [req('r1', 3600_000)]
    render(<HomeInboxChip swap={swapProps} onOpenInbox={vi.fn()} onOpenRequest={vi.fn()} onPayRequest={vi.fn()} onOpenToken={vi.fn()} onReceiveToken={vi.fn()} onDeleteRequest={vi.fn()} />)
    expect(screen.queryByText('swap-chip')).toBeNull()
    expect(screen.getByRole('button', { name: /inbox.chip.request/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'inbox.chip.all:2' })).toBeTruthy()
  })

  it('a swap never folds', () => {
    render(<HomeInboxChip swap={swapProps} onOpenInbox={vi.fn()} onOpenRequest={vi.fn()} onPayRequest={vi.fn()} onOpenToken={vi.fn()} onReceiveToken={vi.fn()} onDeleteRequest={vi.fn()} />)
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(screen.getByText('swap-chip')).toBeTruthy()
  })

  it('a friend request opens a card with accept and decline, not the inbox', () => {
    items = [friend()]
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: 'inbox.chip.friend:Alice' }))
    expect(p.onOpenInbox).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'inbox.accept' }))
    expect(answer).toHaveBeenCalledWith('alice', 'accept')
    fireEvent.click(screen.getByRole('button', { name: 'inbox.decline' }))
    expect(answer).toHaveBeenCalledWith('alice', 'decline')
  })

  it('one token from someone unknown: "sender unknown, amount arrived"; a saved friend is named; it opens that token', () => {
    items = [token('t1', 'stranger')]
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: 'inbox.chip.token:inbox.chip.senderUnknown,₿5000' }))
    expect(p.onOpenToken).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /stra….*xxxx/ }))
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
    fireEvent.click(screen.getByRole('button', { name: /stra….*xxxx/ }))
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

  describe('cards', () => {
    const open = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

    it('a request card: Send pays it, Delete deletes and closes, the others are counted in the link', async () => {
      items = [req('r1', 3600_000), friend(), token('t1', 'stranger')]
      const p = setup()
      open(/inbox.chip.request/)
      expect(screen.getByRole('dialog')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'inbox.chip.later' })).toBeNull()
      expect(screen.getByRole('button', { name: /inbox.chip.moreInbox:2/ })).toBeTruthy()
      await act(async () => { open('inbox.chip.remove') })
      expect(p.onDeleteRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }))
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('a request card stays open when deleting fails, and has no link when it is the only one', async () => {
      items = [req('r1', 3600_000)]
      const p = setup()
      p.onDeleteRequest.mockRejectedValueOnce(new Error('x'))
      open(/inbox.chip.request/)
      expect(screen.queryByRole('button', { name: /moreInbox/ })).toBeNull()
      await act(async () => { open('inbox.chip.remove') })
      expect(screen.getByRole('dialog')).toBeTruthy()
    })

    it('Delete is off while a delete is running', async () => {
      items = [req('r1', 3600_000)]
      const p = setup()
      let done!: () => void
      p.onDeleteRequest.mockImplementationOnce(() => new Promise<void>((r) => { done = r }))
      open(/inbox.chip.request/)
      await act(async () => { open('inbox.chip.remove') })
      expect((screen.getByRole('button', { name: 'inbox.chip.remove' }) as HTMLButtonElement).disabled).toBe(true)
      expect(p.onDeleteRequest).toHaveBeenCalledTimes(1)
      await act(async () => { done() })
    })

    it('a request card: Send closes the card and goes straight to paying it, not through the request sheet', () => {
      items = [req('r1', 3600_000)]
      const p = setup()
      open(/inbox.chip.request/)
      open('inbox.request.pay')
      expect(p.onPayRequest).toHaveBeenCalledTimes(1)
      expect(p.onOpenRequest).not.toHaveBeenCalled()
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('a card whose alert went away does not block the next phrase', () => {
      items = [req('r1', 3600_000)]
      const { rerender } = render(<HomeInboxChip swap={null} onOpenInbox={vi.fn()} onOpenRequest={vi.fn()} onPayRequest={vi.fn()} onOpenToken={vi.fn()} onReceiveToken={vi.fn()} onDeleteRequest={vi.fn()} />)
      open(/inbox.chip.request/)
      expect(screen.getByRole('dialog')).toBeTruthy()
      items = [token('t1', 'alice')]
      rerender(<HomeInboxChip swap={null} onOpenInbox={vi.fn()} onOpenRequest={vi.fn()} onPayRequest={vi.fn()} onOpenToken={vi.fn()} onReceiveToken={vi.fn()} onDeleteRequest={vi.fn()} />)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.getByRole('button', { name: 'inbox.chip.token:Alice,₿5000' })).toBeTruthy()
      items = []
      rerender(<HomeInboxChip swap={swapProps} onOpenInbox={vi.fn()} onOpenRequest={vi.fn()} onPayRequest={vi.fn()} onOpenToken={vi.fn()} onReceiveToken={vi.fn()} onDeleteRequest={vi.fn()} />)
      expect(screen.getByText('swap-chip')).toBeTruthy()
    })

    it('an ended request cannot be paid from its card, even if it ended while the phrase was out', () => {
      items = [req('r1', 5000)]
      setup()
      act(() => { vi.advanceTimersByTime(6000) })
      open(/inbox.chip.request/)
      expect((screen.getByRole('button', { name: 'inbox.request.pay' }) as HTMLButtonElement).disabled).toBe(true)
    })

    it('a live request can be paid from its card', () => {
      items = [req('r1', 50_000)]
      setup()
      open(/inbox.chip.request/)
      expect((screen.getByRole('button', { name: 'inbox.request.pay' }) as HTMLButtonElement).disabled).toBe(false)
    })

    it('a friend card has no do-nothing button for its text, but focus still lands on it', () => {
      items = [friend()]
      setup()
      open(/inbox.chip.friend/)
      const title = document.activeElement as HTMLElement
      expect(title.tagName).toBe('DIV')
      expect(title.textContent).toContain('inbox.chip.friend')
      expect(within(screen.getByRole('dialog')).getAllByRole('button').map((b) => b.textContent)).toEqual(['inbox.accept', 'inbox.decline'])
    })

    it('a friend answer that fails keeps the card open; one that works closes it', async () => {
      items = [friend()]
      setup()
      open(/inbox.chip.friend/)
      answer.mockResolvedValueOnce(false)
      await act(async () => { open('inbox.accept') })
      expect(screen.getByRole('dialog')).toBeTruthy()
      await act(async () => { open('inbox.accept') })
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('tokens nobody signed are not one bundle: the phrase names one token, not a count', () => {
      items = [token('a', undefined), token('b', undefined, 10)]
      setup()
      expect(screen.getByRole('button', { name: 'inbox.chip.token:inbox.chip.senderUnknown,₿5000' })).toBeTruthy()
      open(/inbox.chip.token/)
      expect(screen.queryByRole('button', { name: /inbox.chip.tokensMore/ })).toBeTruthy()
    })

    it('a single waiting token has no "see all" link', () => {
      items = [token('a', 'alice')]
      setup()
      open(/inbox.chip.token/)
      expect(screen.queryByRole('button', { name: /inbox.chip.tokensMore/ })).toBeNull()
    })

    it('a token card from a known mint receives right away; Later only closes it', async () => {
      items = [token('t1', 'stranger')]
      const p = setup()
      open(/inbox.chip.token/)
      open('inbox.chip.later')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(p.onReceiveToken).not.toHaveBeenCalled()
      open(/inbox.chip.token/)
      await act(async () => { open('inbox.chip.receive') })
      expect(p.onReceiveToken).toHaveBeenCalledWith(expect.objectContaining({ externalId: 't1' }))
      expect(p.onOpenToken).not.toHaveBeenCalled()
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('a token card from a mint not used yet sends Receive to the token sheet for the mint check', () => {
      const t = token('t1', 'stranger') as Extract<InboxItem, { kind: 'token' }>
      t.review.token.mintUrl = 'https://new-mint'
      items = [t]
      const p = setup()
      open(/inbox.chip.token/)
      open('inbox.chip.receive')
      expect(p.onOpenToken).toHaveBeenCalledTimes(1)
      expect(p.onReceiveToken).not.toHaveBeenCalled()
    })

    it('the token card link opens the inbox on the tokens', () => {
      items = [token('a', 'stranger'), token('b', 'alice')]
      const p = setup()
      open(/inbox.chip.token/)
      open(/inbox.chip.tokensMore:2/)
      expect(p.onOpenInbox).toHaveBeenCalledWith('token')
    })

    it('the scrim and Escape close a card without acting; focus goes to the title; not aria-modal', () => {
      items = [token('t1', 'stranger')]
      const p = setup()
      open(/inbox.chip.token/)
      expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBeNull()
      expect(document.activeElement?.textContent).toContain('inbox.chip.token')
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      open(/inbox.chip.token/)
      fireEvent.click(screen.getByTestId('home-chip-card-scrim'))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(p.onOpenToken).not.toHaveBeenCalled()
    })

    it('while a card is open the phrase does not fold; after it closes the 8 seconds are over and it folds', () => {
      items = [token('t1', 'stranger')]
      setup()
      open(/inbox.chip.token/)
      act(() => { vi.advanceTimersByTime(20_000) })
      expect(screen.getByRole('dialog')).toBeTruthy()
      fireEvent.click(screen.getByTestId('home-chip-card-scrim'))
      expect(screen.queryByRole('button', { name: /inbox.chip.token:/ })).toBeNull()
    })
  })

  describe('a friend\'s token taken in on its own', () => {
    const arrive = (sender = 'alice', amount = 2000) =>
      act(() => { settled?.({ payload: { transfer: { id: 'x', direction: 'incoming', amount, transportRef: { type: 'nostr-giftwrap', protocol: 'ecash', sender } } } }) })

    it('shows a green "sent" chip for 8 seconds, ahead of the rest and out of the count', () => {
      items = [req('r1', 3600_000)]
      const p = setup()
      arrive()
      const chip = screen.getByRole('button', { name: 'inbox.chip.done:Alice,₿2000' })
      expect(chip.closest('.rounded-full')?.className).toContain('border-accent-success')
      expect(screen.queryByRole('button', { name: /inbox.chip.request/ })).toBeNull()
      expect(screen.getByRole('button', { name: 'inbox.chip.all:1' })).toBeTruthy()
      fireEvent.click(chip)
      expect(p.onOpenInbox).toHaveBeenCalledTimes(1)
      act(() => { vi.advanceTimersByTime(8100) })
      expect(screen.queryByRole('button', { name: /inbox.chip.done/ })).toBeNull()
      expect(screen.getByRole('button', { name: 'inbox.openLabel' })).toBeTruthy()
    })

    it('ignores outgoing transfers and ones that did not come from a friend\'s message', () => {
      setup()
      act(() => { settled?.({ payload: { transfer: { id: 'o', direction: 'outgoing', transportRef: { type: 'nostr-giftwrap', protocol: 'ecash' } } } }) })
      act(() => { settled?.({ payload: { transfer: { id: 'b', direction: 'incoming', transportRef: { type: 'bolt11-melt' } } } }) })
      expect(screen.queryByRole('button', { name: /inbox.chip.done/ })).toBeNull()
    })
  })
})
