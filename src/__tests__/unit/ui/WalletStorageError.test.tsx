import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WalletStorageError } from '@/ui/components/WalletStorageError'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

afterEach(cleanup)

describe('WalletStorageError', () => {
  it.each([
    ['upgrade-failed', 'walletStorageError.upgradeFailed.title'],
    ['newer-version', 'walletStorageError.newerVersion.title'],
  ] as const)('renders %s with retry and contact, and no destructive control', (kind, title) => {
    const onRetry = vi.fn()
    const onContact = vi.fn()
    const { container } = render(<WalletStorageError kind={kind} onRetry={onRetry} onContact={onContact} />)

    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.getByText(title)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'walletStorageError.retry' }))
    fireEvent.click(screen.getByRole('button', { name: 'walletStorageError.contact' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onContact).toHaveBeenCalledTimes(1)
    expect(screen.getAllByRole('button')).toHaveLength(2)
    expect(container.innerHTML).not.toMatch(/logout|reset|wipe|delete/i)
  })

  it('disables retry while retrying', () => {
    render(<WalletStorageError kind="upgrade-failed" onRetry={vi.fn()} onContact={vi.fn()} retrying />)
    const retry = screen.getByRole('button', { name: 'walletStorageError.retrying' }) as HTMLButtonElement
    expect(retry.disabled).toBe(true)
  })
})
