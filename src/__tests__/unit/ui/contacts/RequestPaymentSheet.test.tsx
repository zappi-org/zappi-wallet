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
vi.mock('@/ui/hooks/use-mint-metadata', () => ({ useMintMetadata: () => ({ getDisplayName: (u: string) => `name:${u}`, getIconUrl: () => undefined }) }))
vi.mock('@/ui/components/common/MintIcon', () => ({ MintIcon: () => null }))
// The keypad, the mint list and the memo editor have their own tests: here they are stand-ins.
vi.mock('@/ui/components/payment/AmountEntry', () => ({
  AmountEntry: ({ value, onChange, topSlot, middleSlot, bottomSlot }: { value: string; onChange: (v: string) => void; topSlot: ReactNode; middleSlot: ReactNode; bottomSlot: ReactNode }) => (
    <div>
      {topSlot}
      <input aria-label="amount" value={value} onChange={(e) => onChange(e.target.value)} />
      {middleSlot}
      {bottomSlot}
    </div>
  ),
}))
vi.mock('@/ui/components/payment/MintSelectBottomSheet', () => ({
  MintSelectBottomSheet: ({ isOpen, mintUrls, onSelect }: { isOpen: boolean; mintUrls: string[]; onSelect: (u: string) => void }) =>
    isOpen ? <div>{mintUrls.map((u) => <button key={u} onClick={() => onSelect(u)}>pick:{u}</button>)}</div> : null,
}))
vi.mock('@/ui/screens/Send/MemoSheet', () => ({
  MemoSheet: ({ isOpen, onSave }: { isOpen: boolean; onSave: (m: string) => void }) =>
    isOpen ? <button onClick={() => onSave('  점심값 ')}>save-memo</button> : null,
}))

import { RequestPaymentSheet } from '@/ui/screens/Contacts/RequestPaymentSheet'

const target = { pubkey: 'bob-pk', name: 'Bob', npub: 'npub1bob' }

function setup(mints = ['https://m1']) {
  const props = { target, mints, onSent: vi.fn(), onClose: vi.fn() }
  render(<RequestPaymentSheet {...props} />)
  return props
}
const amount = (text: string) => userEvent.type(screen.getByRole('textbox', { name: 'amount' }), text)
const submit = () => userEvent.click(screen.getByRole('button', { name: 'contacts.request.submit' }))

describe('RequestPaymentSheet', () => {
  beforeEach(() => {
    request.mockReset()
    request.mockResolvedValue({ ok: true, value: { requestId: 'r' } })
  })

  it('needs an amount before it can send', async () => {
    setup()
    expect((screen.getByRole('button', { name: 'contacts.request.submit' }) as HTMLButtonElement).disabled).toBe(true)
    await amount('5000')
    expect((screen.getByRole('button', { name: 'contacts.request.submit' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('sends the amount, the memo and the default mint to the friend, then says it is sent', async () => {
    const p = setup()
    await amount('5000')
    await userEvent.click(screen.getByRole('button', { name: 'receive.amount.addMemo' }))
    await userEvent.click(screen.getByRole('button', { name: 'save-memo' }))
    await submit()
    expect(request).toHaveBeenCalledWith('bob-pk', { amount: 5000, mintUrl: 'https://m1', description: '점심값' })
    expect(p.onSent).toHaveBeenCalledWith('Bob')
  })

  it('an empty memo is left out', async () => {
    setup()
    await amount('1')
    await submit()
    expect(request).toHaveBeenCalledWith('bob-pk', { amount: 1, mintUrl: 'https://m1', description: undefined })
  })

  it('shows why it failed, stays open and lets the user try again', async () => {
    request.mockResolvedValueOnce({ ok: false, error: 'not-delivered' })
    const p = setup()
    await amount('10')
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
    await amount('10')
    await userEvent.dblClick(screen.getByRole('button', { name: 'contacts.request.submit' }))
    expect(request).toHaveBeenCalledTimes(1)
    finish({ ok: true, value: { requestId: 'r' } })
  })

  it('the mint bar opens the mint sheet and the pick is what gets asked for', async () => {
    setup(['https://m1', 'https://m2'])
    await userEvent.click(screen.getByRole('button', { name: 'name:https://m1' }))
    await userEvent.click(screen.getByRole('button', { name: 'pick:https://m2' }))
    await amount('10')
    await submit()
    expect(request).toHaveBeenCalledWith('bob-pk', expect.objectContaining({ mintUrl: 'https://m2' }))
  })

  it('reset clears the amount', async () => {
    setup()
    await amount('10')
    await userEvent.click(screen.getByRole('button', { name: 'common.reset' }))
    expect((screen.getByRole('textbox', { name: 'amount' }) as HTMLInputElement).value).toBe('')
  })
})
