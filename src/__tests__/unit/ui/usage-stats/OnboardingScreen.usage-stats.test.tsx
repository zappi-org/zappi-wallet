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

describe('Onboarding usage statistics consent (when Create is tapped, before the wallet exists)', () => {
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

  const tapCreate = () => fireEvent.click(screen.getByText('onboarding.createWallet'))

  it('shows no sheet on the welcome screen', () => {
    setup()
    expect(sheet()).toBeNull()
    expect(screen.getByText('onboarding.createWallet')).toBeTruthy()
  })

  it('tapping Create opens the sheet (equal-weight buttons) and does not advance yet', async () => {
    setup()
    tapCreate()
    expect(await screen.findByTestId('usage-stats-sheet')).toBeTruthy()
    expect(screen.getByText('usageStats.accept').className).toBe(screen.getByText('usageStats.decline').className)
    expect(screen.queryByText('onboarding.secretRecoveryKey')).toBeNull()
  })

  it.each([
    ['usageStats.accept', true],
    ['usageStats.decline', false],
  ])('%s saves %s, then continues to the mnemonic without a second tap', async (label, value) => {
    const save = vi.fn(async () => {})
    setup({ save })
    tapCreate()
    fireEvent.click(await screen.findByText(label))
    expect(await screen.findByText('onboarding.secretRecoveryKey')).toBeTruthy()
    expect(save).toHaveBeenCalledWith(value)
    expect(save).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(sheet()).toBeNull())
    expect(reload).not.toHaveBeenCalled()
  })

  it('still continues when saving fails, and does not ask again after going back', async () => {
    setup({ save: async () => { throw new Error('quota') } })
    tapCreate()
    fireEvent.click(await screen.findByText('usageStats.decline'))
    expect(await screen.findByText('onboarding.secretRecoveryKey')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('common.back'))
    tapCreate()
    expect(await screen.findByText('onboarding.secretRecoveryKey')).toBeTruthy()
    expect(sheet()).toBeNull()
  })

  it.each([true, false])('goes straight to the mnemonic when usageStats is already %s', async (value) => {
    useAppStore.setState({ settings: { ...useAppStore.getState().settings, usageStats: value } })
    const save = vi.fn(async () => {})
    setup({ save })
    tapCreate()
    expect(await screen.findByText('onboarding.secretRecoveryKey')).toBeTruthy()
    expect(sheet()).toBeNull()
    expect(save).not.toHaveBeenCalled()
  })

  it('wallet creation still happens only at PIN confirmation and reloads once', async () => {
    useAppStore.setState({ settings: { ...useAppStore.getState().settings, usageStats: false } })
    const { onComplete } = setup()
    tapCreate()
    fireEvent.click(await screen.findByRole('checkbox'))
    fireEvent.click(screen.getByText('onboarding.recordComplete'))
    expect(onComplete).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('type-pin'))
    await screen.findByText('onboarding.reenterPin', {}, { timeout: 4000 })
    fireEvent.click(screen.getByTestId('type-pin'))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1), { timeout: 4000 })
    expect(onComplete).toHaveBeenCalledTimes(1)
  })
})
