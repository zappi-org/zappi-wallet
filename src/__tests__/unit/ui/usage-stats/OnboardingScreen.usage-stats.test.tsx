import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }))
vi.mock('@/ui/components/common/NumericKeypad', () => ({
  NumericKeypad: ({ onKeyPress }: { onKeyPress: (k: string) => void }) => (
    <button data-testid="type-pin" onClick={() => '123456'.split('').forEach(onKeyPress)}>pin</button>
  ),
}))

import { OnboardingScreen } from '@/ui/screens/Onboarding/OnboardingScreen'
import { useAppStore } from '@/store'

const reload = vi.fn()
const sheet = () => screen.queryByTestId('usage-stats-sheet')

function setup(opts: { onComplete?: () => Promise<boolean>; save?: (v: boolean) => Promise<void> } = {}) {
  const onComplete = vi.fn(opts.onComplete ?? (async () => true))
  render(<OnboardingScreen onComplete={onComplete} onGenerateMnemonic={() => 'a b c'} onSaveUsageStats={opts.save} />)
  return { onComplete }
}

describe('Onboarding usage statistics consent (before the wallet exists)', () => {
  beforeEach(() => {
    reload.mockClear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } })
    useAppStore.setState({ settings: { ...useAppStore.getState().settings, usageStats: undefined } })
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows on the welcome screen while usageStats is undefined, with two equal-weight buttons', async () => {
    setup()
    expect(await screen.findByTestId('usage-stats-sheet')).toBeTruthy()
    expect(screen.getByText('usageStats.accept').className).toBe(screen.getByText('usageStats.decline').className)
  })

  it.each([true, false])('never shows when usageStats is already %s', (value) => {
    useAppStore.setState({ settings: { ...useAppStore.getState().settings, usageStats: value } })
    setup()
    expect(sheet()).toBeNull()
  })

  it.each([
    ['usageStats.accept', true],
    ['usageStats.decline', false],
  ])('%s saves %s immediately, closes the sheet and does not reload', async (label, value) => {
    const save = vi.fn(async () => {})
    setup({ save })
    fireEvent.click(await screen.findByText(label))
    await waitFor(() => expect(sheet()).toBeNull())
    expect(save).toHaveBeenCalledWith(value)
    expect(reload).not.toHaveBeenCalled()
    expect(screen.getByText('onboarding.createWallet')).toBeTruthy()
  })

  it('still closes and lets onboarding continue when saving fails', async () => {
    setup({ save: async () => { throw new Error('quota') } })
    fireEvent.click(await screen.findByText('usageStats.decline'))
    await waitFor(() => expect(sheet()).toBeNull())
    expect(screen.getByText('onboarding.createWallet')).toBeTruthy()
  })

  it('does not reappear on later steps and wallet creation still reloads once', async () => {
    useAppStore.setState({ settings: { ...useAppStore.getState().settings, usageStats: false } })
    const { onComplete } = setup()
    fireEvent.click(screen.getByText('onboarding.createWallet'))
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByText('onboarding.recordComplete'))
    fireEvent.click(screen.getByTestId('type-pin'))
    await screen.findByText('onboarding.reenterPin', {}, { timeout: 4000 })
    fireEvent.click(screen.getByTestId('type-pin'))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1), { timeout: 4000 })
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(sheet()).toBeNull()
  })
})
