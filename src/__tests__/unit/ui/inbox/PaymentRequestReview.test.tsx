import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import type { IncomingPaymentRequest } from '@/core/domain/friend-payment-request'

let known: string | undefined = 'Bob'
let balanceByMint: Record<string, number> = { 'https://mine': 64000 }
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, o?: Record<string, string>) => (o ? `${key}:${Object.values(o).join(',')}` : key), i18n: { language: 'en' } }),
}))
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) => (isOpen ? <div role="dialog">{children}</div> : null),
}))
vi.mock('@/store', () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ swapOutInFlightByMint: {} }) }))
vi.mock('@/ui/hooks/use-service-registry', () => ({ useServiceRegistry: () => ({ crypto: { encodeNpub: (pk: string) => `npub1${pk}abcdefghij` } }) }))
vi.mock('@/ui/hooks/use-person-name', () => ({ usePersonName: () => ({ known: () => known, whoIs: () => 'x' }) }))
vi.mock('@/ui/hooks/use-mint-metadata', () => ({ useMintMetadata: () => ({ getDisplayName: (u: string) => `mint:${u}` }) }))
vi.mock('@/ui/hooks/use-wallet', () => ({ useWallet: () => ({ balance: { byMint: balanceByMint } }) }))
vi.mock('@/utils/format', () => ({ useFormatSats: () => (n: number) => `₿ ${n}`, useFormatFiat: () => (n: number) => `≈ ${n / 1000}` }))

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
const pay = () => screen.getByRole('button', { name: 'inbox.request.pay' }) as HTMLButtonElement

describe('PaymentRequestReview', () => {
  beforeEach(() => {
    known = 'Bob'
    balanceByMint = { 'https://mine': 64000 }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => { vi.useRealTimers() })

  it('says who asked, for how much, the memo, the mint and the whole wallet balance', () => {
    setup()
    expect(screen.getByText('inbox.request.titleOf:Bob')).toBeTruthy()
    expect(screen.getByText('₿ 2000')).toBeTruthy()
    expect(screen.getByText('≈ 2')).toBeTruthy()
    expect(screen.getByText('“점심값”')).toBeTruthy()
    expect(screen.getByText('mint:https://m')).toBeTruthy()
    // the balance counts a mint the request does not name: it can pay by swapping into the requested one
    expect(screen.getByText('₿ 64000')).toBeTruthy()
    expect(pay().disabled).toBe(false)
  })

  it('has no expiry note and no decline', () => {
    setup()
    expect(screen.queryByText(/expiresIn|expiredNote/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'inbox.request.decline' })).toBeNull()
  })

  it('a friend without a name is titled as such, with the short key under it', () => {
    known = undefined
    setup()
    expect(screen.getByText('inbox.request.titleUnnamed')).toBeTruthy()
    expect(screen.getByText('boba…ghij')).toBeTruthy()
  })

  it('a contact named after its own key counts as unnamed', () => {
    known = 'npub1az708abc'
    setup()
    expect(screen.getByText('inbox.request.titleUnnamed')).toBeTruthy()
  })

  it('a named friend has no key line under the title', () => {
    setup()
    expect(screen.queryByText('boba…ghij')).toBeNull()
  })

  it('pay hands the request to the app', async () => {
    const p = setup()
    await userEvent.click(pay())
    expect(p.onPay).toHaveBeenCalledWith(p.request)
  })

  it('cancel only closes: the request is not answered', async () => {
    const p = setup()
    await userEvent.click(screen.getByRole('button', { name: 'common.cancel' }))
    expect(p.onClose).toHaveBeenCalledTimes(1)
    expect(p.onPay).not.toHaveBeenCalled()
  })

  it('a wallet that cannot cover it says by how much and cannot pay', () => {
    balanceByMint = { 'https://mine': 1200 }
    setup()
    expect(screen.getByText('inbox.request.short:₿ 800')).toBeTruthy()
    expect(pay().disabled).toBe(true)
  })

  it('funds spread over several mints add up', () => {
    balanceByMint = { 'https://a': 1500, 'https://b': 600 }
    setup()
    expect(screen.queryByText(/inbox.request.short/)).toBeNull()
    expect(pay().disabled).toBe(false)
  })

  it('an expired request cannot be paid', () => {
    setup(request({ expiresAt: NOW - 1 }))
    expect(pay().disabled).toBe(true)
  })

  it('shows nothing without a request', () => {
    render(<PaymentRequestReview request={null} onPay={vi.fn()} onClose={vi.fn()} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
