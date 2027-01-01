import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'

const request = vi.fn()
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, o?: Record<string, unknown>) => (o ? `${key}:${Object.values(o).join(',')}` : key) }) }))
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) => (isOpen ? <div role="dialog">{children}</div> : null),
}))
vi.mock('@/ui/hooks/use-service-registry', () => ({ useServiceRegistry: () => ({ friendPaymentRequester: { request } }) }))
vi.mock('@/ui/hooks/use-mint-metadata', () => ({ useMintMetadata: () => ({ getDisplayName: (u: string) => `name:${u}` }) }))

import { RequestPaymentSheet } from '@/ui/screens/Contacts/RequestPaymentSheet'

const target = { pubkey: 'bob-pk', name: 'Bob', npub: 'npub1bob' }

function setup(mints = ['https://m1']) {
  const props = { target, mints, onSent: vi.fn(), onClose: vi.fn() }
  render(<RequestPaymentSheet {...props} />)
  return props
}
const type = async (label: string, text: string) => userEvent.type(screen.getByRole('textbox', { name: label }), text)
const submit = () => userEvent.click(screen.getByRole('button', { name: 'contacts.request.submit' }))

describe('RequestPaymentSheet', () => {
  beforeEach(() => {
    request.mockReset()
    request.mockResolvedValue({ ok: true, value: { requestId: 'r' } })
  })

  it('needs an amount before it can send', async () => {
    setup()
    expect((screen.getByRole('button', { name: 'contacts.request.submit' }) as HTMLButtonElement).disabled).toBe(true)
    await type('contacts.request.amount', '5000')
    expect((screen.getByRole('button', { name: 'contacts.request.submit' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('sends the amount, the memo and the default mint to the friend, then says it is sent', async () => {
    const p = setup()
    await type('contacts.request.amount', '5,0a00')
    await type('contacts.request.memo', '  점심값 ')
    await submit()
    expect(request).toHaveBeenCalledWith('bob-pk', { amount: 5000, mintUrl: 'https://m1', description: '점심값' })
    expect(p.onSent).toHaveBeenCalledWith('Bob')
  })

  it('an empty memo is left out', async () => {
    setup()
    await type('contacts.request.amount', '1')
    await submit()
    expect(request).toHaveBeenCalledWith('bob-pk', { amount: 1, mintUrl: 'https://m1', description: undefined })
  })

  it('keeps the memo within the limit', () => {
    setup()
    expect(screen.getByRole('textbox', { name: 'contacts.request.memo' }).getAttribute('maxlength')).toBe('200')
  })

  it('shows why it failed, stays open and lets the user try again', async () => {
    request.mockResolvedValueOnce({ ok: false, error: 'not-delivered' })
    const p = setup()
    await type('contacts.request.amount', '10')
    await submit()
    expect(screen.getByRole('alert').textContent).toBe('contacts.request.error.notDelivered')
    expect(p.onSent).not.toHaveBeenCalled()

    await submit()
    expect(p.onSent).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('a double tap sends one request', async () => {
    let finish!: (v: unknown) => void
    request.mockReturnValue(new Promise((r) => { finish = r }))
    setup()
    await type('contacts.request.amount', '10')
    await userEvent.dblClick(screen.getByRole('button', { name: 'contacts.request.submit' }))
    expect(request).toHaveBeenCalledTimes(1)
    finish({ ok: true, value: { requestId: 'r' } })
  })

  it('offers a choice of mint only when there is more than one', async () => {
    setup(['https://m1', 'https://m2'])
    await userEvent.click(screen.getByRole('radio', { name: 'name:https://m2' }))
    await type('contacts.request.amount', '10')
    await submit()
    expect(request).toHaveBeenCalledWith('bob-pk', expect.objectContaining({ mintUrl: 'https://m2' }))
  })

  it('one mint is just named', () => {
    setup()
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.getByText('contacts.request.mintLine:name:https://m1')).toBeTruthy()
  })
})
