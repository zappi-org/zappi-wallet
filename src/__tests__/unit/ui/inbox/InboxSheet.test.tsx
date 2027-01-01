import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import type { Inbox, InboxItem } from '@/ui/hooks/use-inbox'
import type { PendingIncomingReview } from '@/core/types'

const act = vi.fn()
const createContact = vi.fn()
const findByAddress = vi.fn()
let contactsReady = true
let contactList: { name: string; addresses: { value: string }[] }[] = []
const addToast = vi.fn()
let orphans: { pubkey: string }[] = []
let inbox: Inbox = { active: [], history: [], needsAttention: false }

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, o?: Record<string, string>) => (o ? `${key}:${Object.values(o).join(',')}` : key), i18n: { language: 'en' } }) }))
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({ isOpen, children, ariaLabelledBy }: { isOpen: boolean; children: ReactNode; ariaLabelledBy?: string }) =>
    isOpen ? <div role="dialog" aria-labelledby={ariaLabelledBy}>{children}</div> : null,
}))
vi.mock('@/store', () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ addToast }) }))
vi.mock('@/ui/hooks/use-contacts', () => ({ useContacts: () => ({ contacts: contactList, isReady: contactsReady, createContact, findByAddress }) }))
vi.mock('@/ui/hooks/use-relations', () => ({ useRelations: () => ({ orphanIncoming: orphans, relationOf: (pk: string) => (pk === 'ghost' ? undefined : { pubkey: pk }) }) }))
vi.mock('@/ui/hooks/use-inbox', () => ({ useInbox: () => inbox }))
vi.mock('@/ui/hooks/use-service-registry', () => ({
  useServiceRegistry: () => ({ relation: { act }, crypto: { encodeNpub: (hex: string) => `npub1${hex}abcdefghijklmnopqrstuvwxyz` } }),
}))
vi.mock('@/utils/relative-time', () => ({ agoLabel: () => 'ago', durationLabel: () => '23 hours' }))
vi.mock('@/ui/hooks/use-mint-metadata', () => ({ useMintMetadata: () => ({ getDisplayName: (u: string) => u }) }))
vi.mock('@/utils/format', () => ({ useFormatSats: () => (n: number) => `₿ ${n}` }))
vi.mock('@/ui/utils/swap-out-labels', () => ({ swapOutStageLabel: (stage: string) => `stage-${stage}` }))

import { InboxSheet } from '@/ui/screens/Inbox/InboxSheet'

const review = (id: string, held = false): PendingIncomingReview => ({
  externalId: id,
  token: { type: 'cashu-token', token: `cashuA-${id}`, amount: { value: 5n, unit: 'sat' }, mintUrl: 'https://mint.one' },
  queuedAt: 1,
  senderPubkey: 'sender',
  source: 'gift-wrap',
  ...(held && { held }),
})
const token = (id: string, held = false): InboxItem => ({ kind: 'token', id: `t:${id}`, at: 3, review: review(id, held) })
const friend: InboxItem = { kind: 'friend', id: 'f:alice', at: 2, relation: { pubkey: 'alice', state: 'incoming', version: 1, changeId: 'c', closedAt: 0, source: 'local' } }
const swap = { kind: 'swap', id: 's:1', at: 1, swap: { id: '1', stage: 'paying', sendAmount: 700 } } as unknown as InboxItem
const req = (over: Record<string, unknown> = {}) => ({ id: 'bob:r1', requestId: 'r1', from: 'bob', creq: 'creqA', amount: 2000, unit: 'sat', mints: ['https://m'], description: '점심값', sentAt: 1, receivedAt: 2, expiresAt: 9, status: 'pending', ...over }) as never
const closed: InboxItem = { kind: 'closed-token', id: 'c:x', at: 0, closed: { externalId: 'x', mintUrl: 'https://mint.one', amount: { value: 8n, unit: 'sat' }, queuedAt: 0, closedAt: 9, outcome: 'received' } }

function setup() {
  const props = { isOpen: true, onClose: vi.fn(), onOpenToken: vi.fn(), onOpenSwap: vi.fn(), onOpenRequest: vi.fn() }
  render(<InboxSheet {...props} />)
  return props
}

describe('InboxSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    act.mockResolvedValue({ ok: true, value: { delivered: true } })
    orphans = [{ pubkey: 'alice' }]
    contactsReady = true
    findByAddress.mockResolvedValue(null)
    createContact.mockResolvedValue({})
    inbox = { active: [token('a'), friend, swap], history: [closed], needsAttention: true }
  })

  it('the All tab names each group in a fixed order, then the history, without counts', () => {
    inbox = { active: [swap, friend, token('a'), { kind: 'request', id: 'q:1', at: 1, request: req(), leftMs: 5 }], history: [closed], needsAttention: true }
    setup()
    const heads = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)
    expect(heads).toEqual(['inbox.group.requests', 'inbox.group.tokens', 'inbox.group.friends', 'inbox.group.swaps', 'inbox.history'])
    expect(screen.getByText('inbox.received')).toBeTruthy()
  })

  it('the other tabs have no group headings, only the history one', async () => {
    inbox = { active: [token('a')], history: [closed], needsAttention: true }
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.chipTokens' }))
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['inbox.history'])
  })

  it('requests are ordered by what ends soonest, tokens newest first', () => {
    const r = (id: string, expiresAt: number): InboxItem => ({ kind: 'request', id: `q:${id}`, at: 1, request: req({ id, expiresAt, description: id }), leftMs: 5 })
    const t = (id: string, at: number, value: bigint): InboxItem => ({ ...token(id), at, review: { ...review(id), senderPubkey: id, token: { ...review(id).token, amount: { value, unit: 'sat' } } } }) as InboxItem
    inbox = { active: [r('late', 9), r('soon', 3), t('old', 1, 11n), t('new', 5, 22n)], history: [], needsAttention: true }
    setup()
    const text = document.body.textContent ?? ''
    expect(text.indexOf('soon')).toBeLessThan(text.indexOf('late'))
    expect(text.indexOf('₿ 22')).toBeLessThan(text.indexOf('₿ 11'))
  })

  it('tokens with no sender are never bundled together', () => {
    const anon = (id: string) => ({ ...token(id), review: { ...review(id), senderPubkey: undefined } }) as InboxItem
    inbox = { active: [anon('a'), anon('b')], history: [], needsAttention: true }
    setup()
    expect(screen.queryByText(/inbox.bundle/)).toBeNull()
    expect(screen.getAllByRole('button', { name: /, inbox.chipTokens, / })).toHaveLength(2)
  })

  it('stays mounted when closed and starts on its category again each time it opens', async () => {
    const props = { onClose: vi.fn(), onOpenToken: vi.fn(), onOpenSwap: vi.fn(), onOpenRequest: vi.fn() }
    const { rerender } = render(<InboxSheet isOpen initialChip="token" {...props} />)
    expect(screen.getByRole('button', { name: 'inbox.chipTokens' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(screen.getByRole('button', { name: 'inbox.chipSwaps' }))
    rerender(<InboxSheet isOpen={false} initialChip="token" {...props} />)
    rerender(<InboxSheet isOpen initialChip="all" {...props} />)
    expect(screen.getByRole('button', { name: 'inbox.chipAll' }).getAttribute('aria-pressed')).toBe('true')
    rerender(<InboxSheet isOpen={false} initialChip="all" {...props} />)
    rerender(<InboxSheet isOpen initialChip="token" {...props} />)
    expect(screen.getByRole('button', { name: 'inbox.chipTokens' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('a kept token is never folded into a bundle', () => {
    inbox = { active: [token('a'), token('b'), token('k', true)], history: [], needsAttention: true }
    setup()
    expect(screen.getByText('inbox.bundle:2,1')).toBeTruthy()
    expect(screen.getByText('inbox.held')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /, inbox.chipTokens, / })).toHaveLength(2)
  })

  it('every row wears a chevron only when a tap opens something', () => {
    inbox = {
      active: [{ kind: 'request', id: 'q:1', at: 1, request: req(), leftMs: 5 }, token('a'), friend, swap],
      history: [closed, { kind: 'closed-request', id: 'x:1', at: 0, request: req({ status: 'paid' }) }],
      needsAttention: true,
    }
    const { container } = render(<InboxSheet isOpen onClose={vi.fn()} onOpenToken={vi.fn()} onOpenSwap={vi.fn()} onOpenRequest={vi.fn()} />)
    expect(container.querySelectorAll('.lucide-chevron-right')).toHaveLength(3)
    for (const b of screen.getAllByRole('button')) {
      if (b.getAttribute('aria-label')?.includes('inbox.chip')) expect(b.querySelector('.lucide-chevron-right')).toBeTruthy()
    }
  })

  it('there is no send or receive button inside a request or token row', () => {
    inbox = { active: [{ kind: 'request', id: 'q:1', at: 1, request: req(), leftMs: 5 }, token('a')], history: [], needsAttention: true }
    setup()
    expect(screen.queryByRole('button', { name: /inbox.request.pay|inbox.chip.receive/ })).toBeNull()
  })

  it('a row reads as name, kind and amount', () => {
    inbox = { active: [{ kind: 'request', id: 'q:1', at: 1, request: req(), leftMs: 5 }], history: [], needsAttention: true }
    contactList = [{ name: 'Bobby', addresses: [{ value: 'npub1bobabcdefghijklmnopqrstuvwxyz' }] }]
    setup()
    expect(screen.getByRole('button', { name: 'Bobby, inbox.chipRequests, ₿ 2000' })).toBeTruthy()
    contactList = []
  })

  it('a token row names the sender (or says unknown) with memo and mint, and a kept one says so under the amount', () => {
    const kept = { ...token('k', true), review: { ...review('k', true), senderPubkey: 'alice' } } as InboxItem
    contactList = [{ name: 'Alice', addresses: [{ value: 'npub1aliceabcdefghijklmnopqrstuvwxyz' }] }]
    const memo = { ...token('m'), review: { ...review('m'), token: { ...review('m').token, memo: '점심' } } } as InboxItem
    inbox = { active: [memo, kept], history: [], needsAttention: true }
    setup()
    expect(screen.getByText('inbox.chip.senderUnknown')).toBeTruthy()
    expect(screen.getByText('점심 · https://mint.one')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Alice/ })).toBeTruthy()
    expect(screen.getByText('inbox.held')).toBeTruthy()
    contactList = []
  })

  it('several waiting tokens from one sender are one bundle row with the summed amount and the mint count', async () => {
    const t = (id: string, mint: string) => ({ ...token(id), review: { ...review(id), token: { ...review(id).token, mintUrl: mint } } }) as InboxItem
    inbox = { active: [t('a', 'https://m1'), t('b', 'https://m2'), t('c', 'https://m1')], history: [], needsAttention: true }
    const p = setup()
    expect(screen.getByText('inbox.bundle:3,2')).toBeTruthy()
    expect(screen.getByText('₿ 15')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /, inbox.chipTokens, / })).toHaveLength(1)
    await userEvent.click(screen.getByText('₿ 15'))
    expect(p.onOpenToken).toHaveBeenCalledTimes(1)
  })

  it('a chip narrows the list to one kind', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.chipSwaps' }))
    expect(screen.getByText('stage-paying')).toBeTruthy()
    expect(screen.queryByText(/inbox.friendRow/)).toBeNull()
    expect(screen.queryByText('inbox.received')).toBeNull()
  })

  it('the token chip holds waiting tokens and finished ones', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.chipTokens' }))
    expect(screen.getByText('inbox.received')).toBeTruthy()
    expect(screen.queryByText(/inbox.friendRow/)).toBeNull()
  })

  it('tapping a waiting token hands it to the token sheet', async () => {
    const p = setup()
    await userEvent.click(screen.getByText('₿ 5'))
    expect(p.onOpenToken).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'a' }))
  })

  it('a kept token says so and can be opened again', async () => {
    inbox = { active: [token('k', true)], history: [], needsAttention: false }
    const p = setup()
    expect(screen.getByText('inbox.held')).toBeTruthy()
    await userEvent.click(screen.getByText('₿ 5'))
    expect(p.onOpenToken).toHaveBeenCalledTimes(1)
  })

  it('names a request sender by contact name, or as unnamed with a short id', () => {
    inbox = { active: [friend], history: [], needsAttention: true }
    contactList = []
    const { unmount } = render(<InboxSheet isOpen onClose={vi.fn()} onOpenToken={vi.fn()} onOpenSwap={vi.fn()} onOpenRequest={vi.fn()} />)
    expect(screen.getByText('contacts.unnamed · alic…wxyz')).toBeTruthy()
    unmount()
    contactList = [{ name: 'Alice', addresses: [{ value: 'npub1aliceabcdefghijklmnopqrstuvwxyz' }] }]
    render(<InboxSheet isOpen onClose={vi.fn()} onOpenToken={vi.fn()} onOpenSwap={vi.fn()} onOpenRequest={vi.fn()} />)
    expect(screen.getByText('Alice')).toBeTruthy()
    contactList = []
  })

  it('a friend request is answered in the row', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.accept' }))
    expect(act).toHaveBeenCalledWith('alice', 'accept')
    await userEvent.click(screen.getByRole('button', { name: 'inbox.decline' }))
    expect(act).toHaveBeenCalledWith('alice', 'decline')
  })

  it('accepting a sender who is not a contact adds them and says so', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.accept' }))
    expect(createContact).toHaveBeenCalledWith({ name: expect.any(String), addresses: ['npub1aliceabcdefghijklmnopqrstuvwxyz'] })
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', message: expect.stringContaining('contacts.relation.addedContact') }))
  })

  it('accepting someone who already is a contact adds nobody', async () => {
    orphans = []
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.accept' }))
    expect(act).toHaveBeenCalledWith('alice', 'accept')
    expect(createContact).not.toHaveBeenCalled()
  })

  it('declining adds nobody', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.decline' }))
    expect(createContact).not.toHaveBeenCalled()
  })

  it('a failed accept adds nobody and says it failed', async () => {
    act.mockResolvedValue({ ok: false })
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.accept' }))
    expect(createContact).not.toHaveBeenCalled()
    expect(addToast).toHaveBeenCalledTimes(1)
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', message: 'contacts.relation.failed' }))
  })

  it('a request that threw also says it failed', async () => {
    act.mockRejectedValue(new Error('boom'))
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.decline' }))
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ message: 'contacts.relation.failed' }))
  })

  it('an answer that did not reach them is said so, and the contact is still added', async () => {
    act.mockResolvedValue({ ok: true, value: { delivered: false } })
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.accept' }))
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', message: 'contacts.relation.notDelivered' }))
    expect(createContact).toHaveBeenCalledTimes(1)
  })

  it('accepted but the contact could not be saved says so', async () => {
    createContact.mockRejectedValue(new Error('disk'))
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.accept' }))
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', message: 'inbox.acceptedNotSaved' }))
    expect(addToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }))
  })

  it('a double tap on Accept answers and adds once, and the buttons wait meanwhile', async () => {
    let release: (v: unknown) => void = () => {}
    act.mockReturnValue(new Promise((r) => { release = r }))
    setup()
    const accept = screen.getByRole('button', { name: 'inbox.accept' })
    await userEvent.dblClick(accept)
    expect((accept as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'inbox.decline' }) as HTMLButtonElement).disabled).toBe(true)
    release({ ok: true, value: { delivered: true } })
    await vi.waitFor(() => expect(createContact).toHaveBeenCalledTimes(1))
    expect(act).toHaveBeenCalledTimes(1)
  })

  it('does not add someone the address book already holds', async () => {
    findByAddress.mockResolvedValue({ id: 'c1' })
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.accept' }))
    expect(act).toHaveBeenCalled()
    expect(createContact).not.toHaveBeenCalled()
  })

  it('the answer buttons wait until the address book has loaded', async () => {
    contactsReady = false
    setup()
    expect((screen.getByRole('button', { name: 'inbox.accept' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'inbox.accept' }))
    expect(act).not.toHaveBeenCalled()
  })

  it('shows answered requests in history with how they were answered, under the friends chip too', async () => {
    const rel = (outcome: 'accepted' | 'declined') => ({ pubkey: 'bob', state: 'none', version: 1, changeId: 'c', closedAt: 0, source: 'local', answered: { outcome, at: 1 } }) as never
    inbox = { active: [], history: [{ kind: 'closed-friend', id: 'a:bob', at: 1, relation: rel('accepted') }, { kind: 'closed-friend', id: 'a:cy', at: 0, relation: rel('declined') }], needsAttention: false }
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.chipFriends' }))
    expect(screen.getByText('inbox.accepted')).toBeTruthy()
    expect(screen.getByText('inbox.declined')).toBeTruthy()
  })

  it('tapping a swap goes to the swap', async () => {
    const p = setup()
    await userEvent.click(screen.getByText('₿ 700'))
    expect(p.onOpenSwap).toHaveBeenCalledTimes(1)
  })

  it('the dialog is named by its heading', () => {
    setup()
    const id = screen.getByRole('dialog').getAttribute('aria-labelledby')
    expect(document.getElementById(id!)?.textContent).toBe('inbox.title')
  })

  it('a friend\'s request shows who, the memo, the amount and the time left, and opens on tap', async () => {
    const request = req()
    inbox = { active: [{ kind: 'request', id: 'q:bob:r1', at: 2, request, leftMs: 5 }], history: [], needsAttention: true }
    const p = setup()
    expect(screen.getByText('₿ 2000')).toBeTruthy()
    expect(screen.getByText('점심값 · ago')).toBeTruthy()
    expect(screen.getByText('inbox.request.left:23 hours')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /₿ 2000/ }))
    expect(p.onOpenRequest).toHaveBeenCalledWith(request)
  })

  it('names the friend from the address book, and a direction icon instead of an initial', () => {
    contactList = [{ name: 'Bobby', addresses: [{ value: 'npub1bobabcdefghijklmnopqrstuvwxyz' }] }]
    inbox = { active: [{ kind: 'request', id: 'q:bob:r1', at: 2, request: req(), leftMs: 5 }], history: [], needsAttention: true }
    setup()
    expect(screen.getByText('Bobby')).toBeTruthy()
    expect(screen.queryByText('B')).toBeNull()
  })

  it('the requests chip narrows the list to requests, waiting and ended', async () => {
    inbox = {
      active: [{ kind: 'request', id: 'q:a', at: 2, request: req(), leftMs: 5 }, friend],
      history: [
        { kind: 'closed-request', id: 'x:a', at: 1, request: req({ id: 'bob:r2', status: 'paid' }) },
        { kind: 'closed-request', id: 'x:b', at: 0, request: req({ id: 'bob:r3', status: 'declined' }) },
        { kind: 'closed-request', id: 'x:c', at: 0, request: req({ id: 'bob:r4', status: 'expired' }) },
      ],
      needsAttention: true,
    }
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.chipRequests' }))
    expect(screen.queryByText(/inbox.friendRow/)).toBeNull()
    expect(screen.getByText('inbox.request.paid')).toBeTruthy()
    expect(screen.getByText('inbox.request.declined')).toBeTruthy()
    expect(screen.getByText('inbox.request.expired')).toBeTruthy()
    expect(screen.getByText('inbox.request.left:23 hours')).toBeTruthy()
  })

  it('an ended request cannot be opened', () => {
    inbox = { active: [], history: [{ kind: 'closed-request', id: 'x:a', at: 1, request: req({ status: 'paid' }) }], needsAttention: false }
    setup()
    expect(screen.queryByRole('button', { name: /₿ 2000/ })).toBeNull()
  })

  it('says so when there is nothing', () => {
    inbox = { active: [], history: [], needsAttention: false }
    setup()
    expect(screen.getByText('inbox.empty')).toBeTruthy()
  })
})
