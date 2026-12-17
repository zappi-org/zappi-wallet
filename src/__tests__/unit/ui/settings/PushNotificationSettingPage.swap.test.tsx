import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PushNotificationSettingPage } from '@/ui/screens/Settings/pages/PushNotificationSettingPage'
import { ServiceContext } from '@/ui/hooks/service-context-value'
import { useAppStore } from '@/store'
import { createMockRegistry } from '@/__tests__/mocks'
import { createPushGatewayMock } from '@/__tests__/helpers/push.mock'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({
    isOpen,
    onClose,
    children,
  }: {
    isOpen: boolean
    onClose: () => void
    children: React.ReactNode
  }) =>
    isOpen ? (
      <div>
        <button data-testid="sheet-dismiss" onClick={onClose} />
        {children}
      </div>
    ) : null,
}))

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

  const trigger = () => screen.getByTestId('swap-push-mode-trigger')
  const option = (mode: string) => screen.getByTestId(`swap-push-mode-${mode}`)

  it('shows the current level in a dropdown field, off by default', () => {
    renderPage()
    expect(trigger()).toHaveTextContent('settings.swapPushMode.off')
    expect(screen.queryByRole('radiogroup')).toBeNull()
  })

  it('is unavailable until push notifications are on', () => {
    renderPage()
    expect(trigger()).toBeDisabled()
  })

  it('opens a picker with all three levels and their descriptions', () => {
    setSettings({ pushNotificationsEnabled: true, swapPushMode: 'reminder' })
    renderPage()
    fireEvent.click(trigger())
    expect(trigger()).toHaveAttribute('aria-expanded', 'true')
    for (const mode of ['off', 'reminder', 'chain']) {
      expect(option(mode)).toHaveAttribute('aria-checked', String(mode === 'reminder'))
      expect(screen.getByText(`settings.swapPushMode.${mode}Description`)).toBeInTheDocument()
    }
  })

  const confirmButton = () => screen.getByText('common.confirm')

  it.each(['off', 'reminder', 'chain'] as const)('selecting %s does not save until confirmed', (mode) => {
    setSettings({ pushNotificationsEnabled: true, swapPushMode: mode === 'off' ? 'chain' : 'off' })
    const save = renderPage()
    fireEvent.click(trigger())
    fireEvent.click(option(mode))
    expect(option(mode)).toHaveAttribute('aria-checked', 'true')
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(confirmButton())
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({ swapPushMode: mode })
    expect(screen.queryByRole('radiogroup')).toBeNull()
  })

  it('confirming an unchanged level just closes the picker', () => {
    setSettings({ pushNotificationsEnabled: true, swapPushMode: 'reminder' })
    const save = renderPage()
    fireEvent.click(trigger())
    fireEvent.click(confirmButton())
    expect(save).not.toHaveBeenCalled()
    expect(screen.queryByRole('radiogroup')).toBeNull()
  })

  it('discards the draft when the picker is dismissed, and reopens on the saved level', () => {
    setSettings({ pushNotificationsEnabled: true, swapPushMode: 'reminder' })
    const save = renderPage()
    fireEvent.click(trigger())
    fireEvent.click(option('chain'))
    fireEvent.click(screen.getByTestId('sheet-dismiss'))
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(trigger())
    expect(option('reminder')).toHaveAttribute('aria-checked', 'true')
    expect(option('chain')).toHaveAttribute('aria-checked', 'false')
  })
})
