import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { RiskyUpdateDialog } from '@/ui/components/common/RiskyUpdateDialog'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function setup(isOpen = true) {
  const handlers = { onClose: vi.fn(), onOpenBackup: vi.fn(), onConfirm: vi.fn() }
  const view = render(<RiskyUpdateDialog isOpen={isOpen} {...handlers} />)
  return { ...handlers, ...view }
}

describe('RiskyUpdateDialog', () => {
  it('renders nothing when closed', () => {
    setup(false)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps Update disabled until the checkbox is checked', async () => {
    const user = userEvent.setup()
    const { onConfirm } = setup()
    const update = screen.getByTestId('risky-update-confirm')
    expect(update).toBeDisabled()

    await user.click(update)
    expect(onConfirm).not.toHaveBeenCalled()

    await user.click(screen.getByTestId('risky-update-ack'))
    expect(update).toBeEnabled()

    await user.click(screen.getByTestId('risky-update-ack'))
    expect(update).toBeDisabled()
  })

  it('confirm calls onConfirm once the box is checked', async () => {
    const user = userEvent.setup()
    const { onConfirm } = setup()
    await user.click(screen.getByTestId('risky-update-ack'))
    await user.click(screen.getByTestId('risky-update-confirm'))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('Cancel closes without confirming', async () => {
    const user = userEvent.setup()
    const { onClose, onConfirm } = setup()
    await user.click(screen.getByTestId('risky-update-cancel'))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('backup shortcut calls onOpenBackup without confirming', async () => {
    const user = userEvent.setup()
    const { onOpenBackup, onConfirm } = setup()
    await user.click(screen.getByTestId('risky-update-backup'))
    expect(onOpenBackup).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('starts unchecked on every open', async () => {
    const user = userEvent.setup()
    const { rerender, onClose, onOpenBackup, onConfirm } = setup()
    await user.click(screen.getByTestId('risky-update-ack'))
    rerender(<RiskyUpdateDialog isOpen={false} onClose={onClose} onOpenBackup={onOpenBackup} onConfirm={onConfirm} />)
    rerender(<RiskyUpdateDialog isOpen onClose={onClose} onOpenBackup={onOpenBackup} onConfirm={onConfirm} />)
    expect(screen.getByTestId('risky-update-ack')).not.toBeChecked()
  })
})
