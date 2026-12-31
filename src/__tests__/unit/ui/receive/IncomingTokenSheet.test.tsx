import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'

import { IncomingTokenSheet, type IncomingTokenSheetProps } from '@/ui/screens/Receive/incoming/IncomingTokenSheet'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({ isOpen, children, dismissible = true, ariaLabelledBy }: { isOpen: boolean; children: ReactNode; dismissible?: boolean; ariaLabelledBy?: string }) =>
    isOpen ? <div role="dialog" aria-labelledby={ariaLabelledBy} data-dismissible={String(dismissible)}>{children}</div> : null,
}))

function setup(over: Partial<IncomingTokenSheetProps> = {}) {
  const props: IncomingTokenSheetProps = {
    isOpen: true,
    amount: '₿ 5,000',
    senderNpub: 'npub1w4v9kzabcdefghijklmnopqrstuvwxyz0123456789p8f2a',
    mintName: 'minibits.cash',
    mintKnown: true,
    otherWaiting: { count: 0, amount: '₿ 0' },
    onReceive: vi.fn().mockResolvedValue(undefined),
    onHold: vi.fn().mockResolvedValue(undefined),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onBlock: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    ...over,
  }
  render(<IncomingTokenSheet {...props} />)
  return props
}

const click = (key: string) => userEvent.click(screen.getByRole('button', { name: key }))

describe('IncomingTokenSheet', () => {
  it('a mint the user already uses is received straight away', async () => {
    const p = setup()
    await click('incomingToken.receive')
    expect(p.onReceive).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('incomingToken.mintTitle')).toBeNull()
  })

  it('a new mint is asked about first, and cancelling goes back without receiving', async () => {
    const p = setup({ mintKnown: false })
    await click('incomingToken.receive')
    expect(screen.getByText('incomingToken.mintTitle')).toBeTruthy()
    expect(p.onReceive).not.toHaveBeenCalled()

    await click('common.cancel')
    expect(screen.getByText('incomingToken.title')).toBeTruthy()

    await click('incomingToken.receive')
    await click('incomingToken.receive')
    expect(p.onReceive).toHaveBeenCalledTimes(1)
  })

  it('keep holds the token', async () => {
    const p = setup()
    await click('incomingToken.hold')
    expect(p.onHold).toHaveBeenCalledTimes(1)
  })

  it('delete warns first and offers to keep it; only the second tap deletes', async () => {
    const p = setup()
    await click('incomingToken.delete')
    expect(screen.getByText('incomingToken.deleteTitle')).toBeTruthy()
    expect(p.onDelete).not.toHaveBeenCalled()

    await click('incomingToken.keep')
    expect(p.onHold).toHaveBeenCalledTimes(1)
    expect(p.onDelete).not.toHaveBeenCalled()
  })

  it('confirming the delete warning deletes', async () => {
    const p = setup()
    await click('incomingToken.delete')
    await click('incomingToken.delete')
    expect(p.onDelete).toHaveBeenCalledTimes(1)
  })

  it('block asks about the tokens already waiting only when there are some', async () => {
    setup()
    await click('incomingToken.block')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('block deletes the waiting tokens only when the box is ticked', async () => {
    const plain = setup({ otherWaiting: { count: 3, amount: '₿ 8,000' } })
    await click('incomingToken.block')
    await click('incomingToken.block')
    expect(plain.onBlock).toHaveBeenCalledWith(false)
  })

  it('a ticked box passes true to block', async () => {
    const ticked = setup({ otherWaiting: { count: 3, amount: '₿ 8,000' } })
    await click('incomingToken.block')
    await userEvent.click(screen.getByRole('checkbox'))
    await click('incomingToken.block')
    expect(ticked.onBlock).toHaveBeenCalledWith(true)
  })

  it('a second tap while one is running is ignored', async () => {
    let finish!: () => void
    const onReceive = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
    setup({ onReceive })
    const button = screen.getByRole('button', { name: 'incomingToken.receive' })
    await userEvent.click(button)
    await userEvent.click(button)
    expect(onReceive).toHaveBeenCalledTimes(1)
    finish()
  })

  it('the block step carries the delete warning, since blocking deletes the token', async () => {
    setup({ amount: '₿ 5,000' })
    await click('incomingToken.block')
    expect(screen.getByText('incomingToken.deleteTitle')).toBeTruthy()
    expect(screen.getByText('incomingToken.deleteBody')).toBeTruthy()
  })

  it('without a known sender there is no Block to tap', () => {
    setup({ canBlock: false })
    expect(screen.queryByRole('button', { name: 'incomingToken.block' })).toBeNull()
    expect(screen.getByRole('button', { name: 'incomingToken.hold' })).toBeTruthy()
  })

  it('cannot be closed while an action runs, and can again once it ends', async () => {
    let finish!: () => void
    const p = setup({ onReceive: vi.fn(() => new Promise<void>((resolve) => { finish = resolve })) })
    await click('incomingToken.receive')
    expect(screen.getByRole('dialog').getAttribute('data-dismissible')).toBe('false')
    await click('common.close')
    expect(p.onClose).not.toHaveBeenCalled()

    finish()
    await vi.waitFor(() => expect(screen.getByRole('dialog').getAttribute('data-dismissible')).toBe('true'))
    await click('common.close')
    expect(p.onClose).toHaveBeenCalledTimes(1)
  })

  it('the dialog is named by its heading', () => {
    setup()
    const id = screen.getByRole('dialog').getAttribute('aria-labelledby')
    expect(id).toBeTruthy()
    expect(document.getElementById(id!)?.textContent).toBe('incomingToken.title')
  })
})
