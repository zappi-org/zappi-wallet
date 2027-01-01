import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'

const request = vi.fn()
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, o?: Record<string, unknown>) => (o ? `${key}:${Object.values(o).join(',')}` : key) }) }))
vi.mock('@/ui/hooks/use-service-registry', () => ({ useServiceRegistry: () => ({ friendPaymentRequester: { request } }) }))
vi.mock('@/ui/hooks/use-mint-metadata', () => ({ useMintMetadata: () => ({ getDisplayName: (u: string) => `name:${u}`, getIconUrl: () => undefined }) }))
// The keypad, the memo editor and the mint list have their own tests: here they are stand-ins.
vi.mock('@/ui/screens/Receive/steps/ReceiveAmountStep', () => ({
  ReceiveAmountStep: (p: {
    title: string; confirmLabel: string; mintDisplayName: string; isLoading: boolean; notice: ReactNode
    onEditMint: () => void; onConfirm: (d: { amount: number; memo: string }) => void; onBack: () => void
  }) => {
    const [amount, setAmount] = useState('')
    const [memo, setMemo] = useState('')
    return (
      <div>
        <h1>{p.title}</h1>
        <button onClick={p.onBack}>back</button>
        <button onClick={p.onEditMint}>{p.mintDisplayName}</button>
        <input aria-label="amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <input aria-label="memo" value={memo} onChange={(e) => setMemo(e.target.value)} />
        {p.notice}
        <button onClick={() => { setAmount(''); setMemo('') }}>reset</button>
        <button disabled={!(Number(amount) > 0)} onClick={() => p.onConfirm({ amount: Number(amount), memo })}>{p.confirmLabel}</button>
      </div>
    )
  },
}))
vi.mock('@/ui/components/payment/MintSelectBottomSheet', () => ({
  MintSelectBottomSheet: ({ isOpen, mintUrls, onSelect }: { isOpen: boolean; mintUrls: string[]; onSelect: (u: string) => void }) =>
    isOpen ? <div>{mintUrls.map((u) => <button key={u} onClick={() => onSelect(u)}>pick:{u}</button>)}</div> : null,
}))

import { RequestPaymentScreen } from '@/ui/screens/Contacts/RequestPaymentScreen'

const target = { pubkey: 'bob-pk', name: 'Bob', npub: 'npub1bob' }

function setup(mints = ['https://m1']) {
  const props = { target, mints, onSent: vi.fn(), onClose: vi.fn() }
  render(<RequestPaymentScreen {...props} />)
  return props
}
const amount = (text: string) => userEvent.type(screen.getByRole('textbox', { name: 'amount' }), text)
const submit = () => userEvent.click(screen.getByRole('button', { name: 'contacts.request.submit' }))

describe('RequestPaymentScreen', () => {
  beforeEach(() => {
    request.mockReset()
    request.mockResolvedValue({ ok: true, value: { requestId: 'r' } })
  })

  it('is a dialog that owns the keyboard: Escape goes back, the screen behind is inert, focus comes in', async () => {
    const behind = document.body.appendChild(document.createElement('div'))
    const props = setup()
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('contacts.request.title:Bob')
    expect(behind.hasAttribute('inert')).toBe(true)
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
    await userEvent.keyboard('{Escape}')
    expect(props.onClose).toHaveBeenCalledTimes(1)
    behind.remove()
  })

  it('with no mint to receive on it says so instead of doing nothing', async () => {
    setup([])
    await amount('5000')
    await submit()
    expect(screen.getByRole('alert').textContent).toBe('contacts.request.noMint')
    expect(request).not.toHaveBeenCalled()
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
    await userEvent.type(screen.getByRole('textbox', { name: 'memo' }), '  점심값 ')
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
    await userEvent.click(screen.getByRole('button', { name: 'reset' }))
    expect((screen.getByRole('textbox', { name: 'amount' }) as HTMLInputElement).value).toBe('')
  })

  it('is a full screen titled with the friend, and back closes it', async () => {
    const p = setup()
    expect(screen.getByRole('heading').textContent).toBe('contacts.request.title:Bob')
    await userEvent.click(screen.getByRole('button', { name: 'back' }))
    expect(p.onClose).toHaveBeenCalled()
  })

  it('renders nothing without a target', () => {
    render(<RequestPaymentScreen target={null} mints={['https://m1']} onSent={vi.fn()} onClose={vi.fn()} />)
    expect(screen.queryByRole('heading')).toBeNull()
  })
})
