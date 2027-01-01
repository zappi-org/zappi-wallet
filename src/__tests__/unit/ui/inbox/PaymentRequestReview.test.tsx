import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import type { IncomingPaymentRequest } from '@/core/domain/friend-payment-request'

const decline = vi.fn()
const addToast = vi.fn()
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, o?: Record<string, string>) => (o ? `${key}:${Object.values(o).join(',')}` : key), i18n: { language: 'en' } }),
}))
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) => (isOpen ? <div role="dialog">{children}</div> : null),
}))
vi.mock('@/store', () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ addToast }) }))
vi.mock('@/ui/hooks/use-service-registry', () => ({ useServiceRegistry: () => ({ friendPaymentRequest: { decline } }) }))
vi.mock('@/ui/hooks/use-person-name', () => ({ usePersonName: () => ({ whoIs: (pk: string) => `who:${pk}`, known: () => undefined }) }))
vi.mock('@/ui/hooks/use-mint-metadata', () => ({ useMintMetadata: () => ({ getDisplayName: (u: string) => `mint:${u}` }) }))
vi.mock('@/utils/format', () => ({ useFormatSats: () => (n: number) => `₿ ${n}` }))

import { PaymentRequestReview } from '@/ui/screens/Inbox/PaymentRequestReview'

const NOW = 1_700_000_000_000
const request = (over: Partial<IncomingPaymentRequest> = {}): IncomingPaymentRequest => ({
  id: 'bob:r1', requestId: 'r1', from: 'bob', creq: 'creqA1', amount: 2000, unit: 'sat', mints: ['https://m'], description: '점심값',
  sentAt: NOW - 1000, receivedAt: NOW - 500, expiresAt: NOW + 23 * 3600_000, status: 'pending', ...over,
})

function setup(r = request()) {
  const props = { request: r, onPay: vi.fn(), onClose: vi.fn() }
  render(<PaymentRequestReview {...props} />)
  return props
}

describe('PaymentRequestReview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    decline.mockResolvedValue(true)
  })
  afterEach(() => { vi.useRealTimers() })

  it('says who asked, for how much, the memo, the mint and when it ends', () => {
    setup()
    expect(screen.getByText('inbox.request.ask:who:bob')).toBeTruthy()
    expect(screen.getByText('₿ 2000')).toBeTruthy()
    expect(screen.getByText('“점심값”')).toBeTruthy()
    expect(screen.getByText('mint:https://m')).toBeTruthy()
    expect(screen.getByText(/inbox.request.expiresIn/)).toBeTruthy()
  })

  it('pay hands the request to the app', async () => {
    const p = setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.request.pay' }))
    expect(p.onPay).toHaveBeenCalledWith(p.request)
    expect(decline).not.toHaveBeenCalled()
  })

  it('decline declines that request and goes back', async () => {
    const p = setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.request.decline' }))
    expect(decline).toHaveBeenCalledWith('bob:r1')
    expect(p.onClose).toHaveBeenCalledTimes(1)
    expect(p.onPay).not.toHaveBeenCalled()
  })

  it('a request that was not waiting any more says so and still goes back', async () => {
    decline.mockResolvedValue(false)
    const p = setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.request.decline' }))
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ message: 'inbox.request.gone' }))
    expect(p.onClose).toHaveBeenCalledTimes(1)
  })

  it('a decline that fails stays open and says so', async () => {
    decline.mockRejectedValue(new Error('db'))
    const p = setup()
    await userEvent.click(screen.getByRole('button', { name: 'inbox.request.decline' }))
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', message: 'inbox.request.declineFailed' }))
    expect(p.onClose).not.toHaveBeenCalled()
  })

  it('a double tap on decline declines once', async () => {
    let finish!: (v: boolean) => void
    decline.mockReturnValue(new Promise<boolean>((r) => { finish = r }))
    setup()
    await userEvent.dblClick(screen.getByRole('button', { name: 'inbox.request.decline' }))
    expect(decline).toHaveBeenCalledTimes(1)
    finish(true)
  })

  it('an expired request cannot be paid', () => {
    setup(request({ expiresAt: NOW - 1 }))
    expect((screen.getByRole('button', { name: 'inbox.request.pay' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('inbox.request.expiredNote')).toBeTruthy()
  })

  it('shows nothing without a request', () => {
    render(<PaymentRequestReview request={null} onPay={vi.fn()} onClose={vi.fn()} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
