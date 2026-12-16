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

describe('swap alerts toggle', () => {
  beforeEach(() => setSettings({ pushNotificationsEnabled: false, swapPushEnabled: false }))

  it('is unavailable until push notifications are on', () => {
    renderPage()
    expect(screen.getByRole('switch', { name: 'settings.swapPushNotifications' })).toBeDisabled()
  })

  it('warns what the notification server can see', () => {
    renderPage()
    expect(screen.getByText('settings.swapPushNotificationsDescription')).toBeInTheDocument()
  })

  it('saves the choice once push notifications are on', () => {
    setSettings({ pushNotificationsEnabled: true })
    const save = renderPage()
    const toggle = screen.getByRole('switch', { name: 'settings.swapPushNotifications' })
    expect(toggle).toBeEnabled()
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(toggle)
    expect(save).toHaveBeenCalledWith({ swapPushEnabled: true })
  })
})
