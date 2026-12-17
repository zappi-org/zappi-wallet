import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }))
vi.mock('@/ui/components/common/NumericKeypad', () => ({
  NumericKeypad: ({ onKeyPress }: { onKeyPress: (k: string) => void }) => (
    <button data-testid="type-pin" onClick={() => '123456'.split('').forEach(onKeyPress)}>pin</button>
  ),
}))

import { OnboardingScreen } from '@/ui/screens/Onboarding/OnboardingScreen'

const reload = vi.fn()

async function reachConsent(onComplete: () => Promise<boolean>, onSaveUsageStats?: (v: boolean) => Promise<void>) {
  render(<OnboardingScreen onComplete={onComplete} onGenerateMnemonic={() => 'a b c'} onSaveUsageStats={onSaveUsageStats} />)
  fireEvent.click(screen.getByText('onboarding.createWallet'))
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByText('onboarding.recordComplete'))
  fireEvent.click(screen.getByTestId('type-pin'))
  await screen.findByText('onboarding.reenterPin', {}, { timeout: 4000 })
  fireEvent.click(screen.getByTestId('type-pin'))
}

describe('Onboarding usage statistics consent step', () => {
  beforeEach(() => {
    reload.mockClear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } })
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows after the wallet is created, with two equal-weight buttons, and does not reload yet', async () => {
    await reachConsent(async () => true)
    const accept = await screen.findByText('usageStats.accept', {}, { timeout: 4000 })
    const decline = screen.getByText('usageStats.decline')
    expect(accept.className).toBe(decline.className)
    expect(reload).not.toHaveBeenCalled()
  })

  it.each([
    ['usageStats.accept', true],
    ['usageStats.decline', false],
  ])('%s saves %s then continues', async (label, value) => {
    const save = vi.fn(async () => {})
    await reachConsent(async () => true, save)
    fireEvent.click(await screen.findByText(label, {}, { timeout: 4000 }))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(save).toHaveBeenCalledWith(value)
  })

  it('continues even when saving fails', async () => {
    const save = vi.fn(async () => { throw new Error('quota') })
    await reachConsent(async () => true, save)
    fireEvent.click(await screen.findByText('usageStats.decline', {}, { timeout: 4000 }))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('is not shown when wallet creation fails', async () => {
    await reachConsent(async () => false)
    await screen.findByText('onboarding.walletSetupFailed', {}, { timeout: 4000 })
    expect(screen.queryByText('usageStats.accept')).toBeNull()
  })
})
