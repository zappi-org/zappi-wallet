import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PushNotificationSettingPage } from '@/ui/screens/Settings/pages/PushNotificationSettingPage'
import { ServiceContext } from '@/ui/hooks/service-context-value'
import { useAppStore } from '@/store'
import { createMockRegistry } from '@/__tests__/mocks'
import { createPushGatewayMock } from '@/__tests__/helpers/push.mock'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function renderPage(saveSettings = vi.fn().mockResolvedValue(undefined)) {
  const registry = createMockRegistry({ pushNotifications: createPushGatewayMock() as never })
  render(
    <ServiceContext.Provider value={registry}>
      <PushNotificationSettingPage onBack={vi.fn()} saveSettings={saveSettings} />
    </ServiceContext.Provider>,
  )
  return saveSettings
}

function setSettings(patch: Record<string, unknown>) {
  useAppStore.setState((state) => ({ settings: { ...state.settings, ...patch } }))
}

describe('swap alerts level', () => {
  beforeEach(() => setSettings({ pushNotificationsEnabled: false, swapPushMode: 'off' }))

  const radio = (mode: string) => screen.getByRole('radio', { name: new RegExp(`settings.swapPushMode.${mode}(?!Description)`) })

  it('offers off, reminders only and progress alerts, off by default', () => {
    renderPage()
    expect(radio('off')).toHaveAttribute('aria-checked', 'true')
    expect(radio('reminder')).toHaveAttribute('aria-checked', 'false')
    expect(radio('chain')).toHaveAttribute('aria-checked', 'false')
  })

  it('is unavailable until push notifications are on', () => {
    renderPage()
    for (const mode of ['off', 'reminder', 'chain']) expect(radio(mode)).toBeDisabled()
  })

  it('says what the notification server learns at the chain level', () => {
    renderPage()
    expect(screen.getByText('settings.swapPushMode.chainDescription')).toBeInTheDocument()
    expect(screen.getByText('settings.swapPushMode.reminderDescription')).toBeInTheDocument()
  })

  it.each(['reminder', 'chain'] as const)('saves the %s choice once push notifications are on', (mode) => {
    setSettings({ pushNotificationsEnabled: true })
    const save = renderPage()
    expect(radio(mode)).toBeEnabled()
    fireEvent.click(radio(mode))
    expect(save).toHaveBeenCalledWith({ swapPushMode: mode })
  })
})
