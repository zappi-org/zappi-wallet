import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { AddContactBody } from '@/ui/screens/Contacts/AddContactSheets'

// The scanner and QR code pull in native-only code the body does not use.
vi.mock('@/ui/components/common/QrScannerModal', () => ({ QrScannerModal: () => null }))
vi.mock('@/ui/components/common/QRCodeDisplay', () => ({ QRCodeDisplay: () => null }))
vi.mock('@/ui/components/common/BottomSheet', () => ({ BottomSheet: () => null }))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const props = (over: Partial<React.ComponentProps<typeof AddContactBody>> = {}) => ({
  title: 'T', onClose: vi.fn(), onSubmit: vi.fn().mockResolvedValue(true), error: '', busy: false,
  onTyping: vi.fn(), onScan: vi.fn(), ...over,
})

describe('AddContactBody', () => {
  it('shows the refusal under the field and keeps what was typed', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(false)
    const { rerender } = render(<AddContactBody {...props({ onSubmit })} />)
    const input = screen.getByRole('textbox') as HTMLInputElement
    await user.type(input, 'nobody@nowhere{Enter}')
    expect(onSubmit).toHaveBeenCalledWith('nobody@nowhere')
    await waitFor(() => expect(input.value).toBe('nobody@nowhere'))
    rerender(<AddContactBody {...props({ onSubmit, error: 'contacts.verify.noRelay' })} />)
    expect(screen.getByRole('alert').textContent).toBe('contacts.verify.noRelay')
    expect(input.getAttribute('aria-invalid')).toBe('true')
  })

  it('empties the field once the value is taken', async () => {
    const user = userEvent.setup()
    render(<AddContactBody {...props()} />)
    const input = screen.getByRole('textbox') as HTMLInputElement
    await user.type(input, 'bob@zappi.space{Enter}')
    await waitFor(() => expect(input.value).toBe(''))
  })

  it('clears the message when typing resumes', async () => {
    const user = userEvent.setup()
    const onTyping = vi.fn()
    render(<AddContactBody {...props({ error: 'x', onTyping })} />)
    await user.type(screen.getByRole('textbox'), 'a')
    expect(onTyping).toHaveBeenCalled()
  })

  it('leaves out the share row without onShareMine', () => {
    const { rerender } = render(<AddContactBody {...props()} />)
    expect(screen.queryByText('contacts.add.shareMine')).toBeNull()
    rerender(<AddContactBody {...props({ onShareMine: vi.fn() })} />)
    expect(screen.getByText('contacts.add.shareMine')).toBeTruthy()
  })
})
