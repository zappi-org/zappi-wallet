import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }))
vi.mock('@/ui/screens/Settings/components/SettingsDetailPage', () => ({
  SettingsDetailPage: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

import { PrivacySettingPage } from '@/ui/screens/Settings/pages/PrivacySettingPage'
import { useAppStore } from '@/store'

describe('PrivacySettingPage usage statistics switch', () => {
  const saveSettings = vi.fn(async () => {})
  const usageSwitch = () => screen.getByRole('switch', { name: 'usageStats.settingsLabel' })

  beforeEach(() => {
    saveSettings.mockClear()
    useAppStore.setState({ settings: { ...useAppStore.getState().settings, usageStats: undefined } })
  })
  afterEach(cleanup)

  it('is off when never asked and turns on by saving true', () => {
    render(<PrivacySettingPage onBack={() => {}} saveSettings={saveSettings} />)
    expect(usageSwitch().getAttribute('aria-checked')).toBe('false')
    fireEvent.click(usageSwitch())
    expect(saveSettings).toHaveBeenCalledWith({ usageStats: true })
  })

  it('reflects an opt-in and saves false when turned off', () => {
    useAppStore.setState({ settings: { ...useAppStore.getState().settings, usageStats: true } })
    render(<PrivacySettingPage onBack={() => {}} saveSettings={saveSettings} />)
    expect(usageSwitch().getAttribute('aria-checked')).toBe('true')
    fireEvent.click(usageSwitch())
    expect(saveSettings).toHaveBeenCalledWith({ usageStats: false })
  })

  it('shows only the link until pressed, then opens the info sheet that closes normally', async () => {
    render(<PrivacySettingPage onBack={() => {}} saveSettings={saveSettings} />)
    expect(screen.queryByTestId('usage-stats-sheet')).toBeNull()
    fireEvent.click(screen.getByText('usageStats.link'))
    expect(await screen.findByTestId('usage-stats-sheet')).toBeTruthy()
    expect(screen.getByText('usageStats.sent.errorCode')).toBeTruthy()
    expect(screen.getByText('usageStats.notSent.unlock')).toBeTruthy()
    expect(screen.queryByText('usageStats.accept')).toBeNull()
    fireEvent.click(screen.getByText('common.close'))
    await waitFor(() => expect(screen.queryByTestId('usage-stats-sheet')).toBeNull())
  })
})
