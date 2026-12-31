import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import type { PendingIncomingReview } from '@/core/types'

const addToast = vi.fn()
const state = {
  addToast,
  settings: { mints: ['https://known.mint'] as string[] },
  pendingIncomingReviews: [] as PendingIncomingReview[],
}
const registry = {
  incomingReviewQueue: { hold: vi.fn().mockResolvedValue(undefined) },
  relation: { act: vi.fn().mockResolvedValue({ ok: true, value: {} }) },
  crypto: { encodeNpub: (hex: string) => `npub-of-${hex}` },
}

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/store', () => ({ useAppStore: (sel: (s: typeof state) => unknown) => sel(state) }))
vi.mock('@/ui/hooks/use-service-registry', () => ({ useServiceRegistry: () => registry }))
vi.mock('@/ui/hooks/use-mint-metadata', () => ({ useMintMetadata: () => ({ getDisplayName: (u: string) => u }) }))
vi.mock('@/utils/format', () => ({ useFormatSats: () => (n: number) => `₿ ${n}`, useFormatFiat: () => () => null }))
vi.mock('@/ui/utils/error-i18n', () => ({ translateError: () => 'translated' }))
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) => (isOpen ? <div>{children}</div> : null),
}))

import { IncomingTokenReview } from '@/ui/screens/Receive/incoming/IncomingTokenReview'

function review(id: string, over: Partial<PendingIncomingReview> = {}): PendingIncomingReview {
  return {
    externalId: id,
    token: { type: 'cashu-token', token: `cashuA-${id}`, amount: { value: 5n, unit: 'sat' }, mintUrl: 'https://known.mint' },
    queuedAt: 1,
    senderPubkey: 'sender-pk',
    source: 'gift-wrap',
    ...over,
  }
}

const click = (key: string) => userEvent.click(screen.getByRole('button', { name: key }))

function setup(current = review('a'), over: Partial<React.ComponentProps<typeof IncomingTokenReview>> = {}) {
  const props = {
    review: current,
    onReceiveToken: vi.fn().mockResolvedValue({ success: true, transactionId: 'tx-1' }),
    onAddTrustedMint: vi.fn().mockResolvedValue(true),
    onResolve: vi.fn().mockResolvedValue(undefined),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onDone: vi.fn(),
    onDismiss: vi.fn(),
    ...over,
  }
  render(<IncomingTokenReview {...props} />)
  return props
}

describe('IncomingTokenReview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.settings.mints = ['https://known.mint']
    state.pendingIncomingReviews = []
    registry.relation.act.mockResolvedValue({ ok: true, value: {} })
  })

  it('receives a token from a known mint, resolves the review and moves on', async () => {
    const p = setup()
    await click('incomingToken.receive')

    expect(p.onAddTrustedMint).not.toHaveBeenCalled()
    expect(p.onReceiveToken).toHaveBeenCalledWith('cashuA-a')
    expect(p.onResolve).toHaveBeenCalledWith({ review: p.review, transactionId: 'tx-1' })
    expect(p.onDone).toHaveBeenCalledTimes(1)
  })

  it('a new mint is added to the user\'s mints before the token is received', async () => {
    const p = setup(review('n', { token: { type: 'cashu-token', token: 'cashuA-n', amount: { value: 5n, unit: 'sat' }, mintUrl: 'https://new.mint' } }))
    await click('incomingToken.receive')
    await click('incomingToken.receive')

    expect(p.onAddTrustedMint).toHaveBeenCalledWith('https://new.mint')
    expect(vi.mocked(p.onAddTrustedMint).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(p.onReceiveToken).mock.invocationCallOrder[0])
  })

  it('a failed receive shows the error, resolves nothing and keeps the sheet', async () => {
    const p = setup(review('a'), { onReceiveToken: vi.fn().mockResolvedValue({ success: false, error: new Error('spent') }) })
    await click('incomingToken.receive')

    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }))
    expect(p.onResolve).not.toHaveBeenCalled()
    expect(p.onDone).not.toHaveBeenCalled()
  })

  it('keep holds the token in the queue and moves on', async () => {
    const p = setup()
    await click('incomingToken.hold')

    expect(registry.incomingReviewQueue.hold).toHaveBeenCalledWith('a')
    expect(p.onDone).toHaveBeenCalledTimes(1)
  })

  it('delete goes through the delete handler', async () => {
    const p = setup()
    await click('incomingToken.delete')
    await click('incomingToken.delete')

    expect(p.onDelete).toHaveBeenCalledWith(p.review)
    expect(p.onDone).toHaveBeenCalledTimes(1)
  })

  it('block blocks the sender and deletes this token, leaving the others unless asked', async () => {
    state.pendingIncomingReviews = [review('a'), review('b'), review('c', { senderPubkey: 'someone-else' })]
    const p = setup()
    await click('incomingToken.block')
    await click('incomingToken.block')

    expect(registry.relation.act).toHaveBeenCalledWith('sender-pk', 'block')
    expect(p.onDelete).toHaveBeenCalledTimes(1)
    expect(p.onDelete).toHaveBeenCalledWith(p.review)
  })

  it('block with the box ticked also deletes that sender\'s other tokens, and only theirs', async () => {
    const b = review('b')
    state.pendingIncomingReviews = [review('a'), b, review('c', { senderPubkey: 'someone-else' })]
    const p = setup()
    await click('incomingToken.block')
    await userEvent.click(screen.getByRole('checkbox'))
    await click('incomingToken.block')

    expect(vi.mocked(p.onDelete).mock.calls.map(([r]) => r.externalId)).toEqual(['b', 'a'])
  })

  it('a block that fails deletes nothing', async () => {
    registry.relation.act.mockResolvedValue({ ok: false, error: 'invalid-transition' })
    state.pendingIncomingReviews = [review('a'), review('b')]
    const p = setup()
    await click('incomingToken.block')
    await userEvent.click(screen.getByRole('checkbox'))
    await click('incomingToken.block')

    expect(p.onDelete).not.toHaveBeenCalled()
    expect(p.onDone).not.toHaveBeenCalled()
  })

  it('closing the sheet dismisses the review without touching it', async () => {
    const p = setup()
    await click('common.close')

    expect(p.onDismiss).toHaveBeenCalledWith(p.review)
    expect(p.onDelete).not.toHaveBeenCalled()
    expect(p.onDone).not.toHaveBeenCalled()
  })
})
