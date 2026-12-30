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

let gateway: ReturnType<typeof createPushGatewayMock>

function renderPage(saveSettings = vi.fn().mockResolvedValue(undefined)) {
  gateway = createPushGatewayMock()
  const registry = createMockRegistry({ pushNotifications: gateway as never })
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
  const confirmButton = () => screen.getByText('common.confirm')

  it('shows the current level in a dropdown field, off by default', () => {
    renderPage()
    expect(trigger()).toHaveTextContent('settings.swapPushMode.off')
    expect(screen.queryByRole('radiogroup', { name: 'settings.swapPushNotifications' })).toBeNull()
  })

  it('can be chosen while the other push alerts are off', () => {
    renderPage()
    expect(trigger()).toBeEnabled()
  })

  it('lists the levels from most to least alerting', () => {
    renderPage()
    fireEvent.click(trigger())
    const order = screen.getAllByRole('radio', { name: /settings\.swapPushMode\./ }).map((r) => r.getAttribute('data-testid'))
    expect(order).toEqual(['swap-push-mode-chain', 'swap-push-mode-reminder', 'swap-push-mode-off'])
  })

  it('subscribes when a level is chosen with every other alert off', async () => {
    const save = renderPage()
    fireEvent.click(trigger())
    fireEvent.click(option('reminder'))
    fireEvent.click(confirmButton())
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({ swapPushMode: 'reminder' }))
    expect(gateway.enableDetailed).toHaveBeenCalled()
  })

  it('keeps the subscription when swap alerts go off but push alerts stay on', async () => {
    setSettings({ pushNotificationsEnabled: true, swapPushMode: 'chain' })
    const save = renderPage()
    fireEvent.click(trigger())
    fireEvent.click(option('off'))
    fireEvent.click(confirmButton())
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({ swapPushMode: 'off' }))
    expect(gateway.disable).not.toHaveBeenCalled()
  })

  it('drops the subscription when the last alert goes off', async () => {
    setSettings({ pushNotificationsEnabled: false, swapPushMode: 'chain' })
    const save = renderPage()
    fireEvent.click(trigger())
    fireEvent.click(option('off'))
    fireEvent.click(confirmButton())
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({ swapPushMode: 'off' }))
    await vi.waitFor(() => expect(gateway.disable).toHaveBeenCalled())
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
    expect(screen.queryByRole('radiogroup', { name: 'settings.swapPushNotifications' })).toBeNull()
  })

  it('confirming an unchanged level just closes the picker', () => {
    setSettings({ pushNotificationsEnabled: true, swapPushMode: 'reminder' })
    const save = renderPage()
    fireEvent.click(trigger())
    fireEvent.click(confirmButton())
    expect(save).not.toHaveBeenCalled()
    expect(screen.queryByRole('radiogroup', { name: 'settings.swapPushNotifications' })).toBeNull()
  })

  it('discards the draft when the picker is dismissed, and reopens on the saved level', () => {
    setSettings({ pushNotificationsEnabled: true, swapPushMode: 'reminder' })
    const save = renderPage()
    fireEvent.click(trigger())
    fireEvent.click(option('chain'))
    fireEvent.click(screen.getByTestId('sheet-dismiss'))
    expect(screen.queryByRole('radiogroup', { name: 'settings.swapPushNotifications' })).toBeNull()
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(trigger())
    expect(option('reminder')).toHaveAttribute('aria-checked', 'true')
    expect(option('chain')).toHaveAttribute('aria-checked', 'false')
  })
})

describe('what pushes show', () => {
  const radio = (level: string) => screen.getByTestId(`push-level-${level}`)

  it('shows details when push is on and details are not turned off', () => {
    setSettings({ pushNotificationsEnabled: true, pushShowContent: undefined })
    renderPage()
    expect(radio('content')).toHaveAttribute('aria-checked', 'true')
  })

  it.each([
    [{ pushNotificationsEnabled: true, pushShowContent: false }, 'hidden'],
    [{ pushNotificationsEnabled: false, pushShowContent: true }, 'off'],
  ])('reads %j as %s', (settings, level) => {
    setSettings(settings)
    renderPage()
    expect(radio(level)).toHaveAttribute('aria-checked', 'true')
  })

  it('switches between showing and hiding without touching the push subscription', () => {
    setSettings({ pushNotificationsEnabled: true, pushShowContent: true })
    const save = renderPage()
    fireEvent.click(radio('hidden'))
    expect(save).toHaveBeenCalledWith({ pushShowContent: false })
  })

  it('asks before turning push off and only then turns it off', async () => {
    setSettings({ pushNotificationsEnabled: true, pushShowContent: true, swapPushMode: 'off' })
    const save = renderPage()
    fireEvent.click(radio('off'))
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('settings.pushOffConfirmAction'))
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({ pushNotificationsEnabled: false }))
    expect(gateway.disable).toHaveBeenCalled()
  })

  it('cancelling the confirmation leaves push on', () => {
    setSettings({ pushNotificationsEnabled: true, pushShowContent: true })
    const save = renderPage()
    fireEvent.click(radio('off'))
    fireEvent.click(screen.getByText('common.cancel'))
    expect(save).not.toHaveBeenCalled()
  })

  it('turns push on together with the chosen level', async () => {
    setSettings({ pushNotificationsEnabled: false, pushShowContent: true })
    const save = renderPage()
    fireEvent.click(radio('hidden'))
    await vi.waitFor(() =>
      expect(save).toHaveBeenCalledWith({ pushNotificationsEnabled: true, pushShowContent: false }),
    )
  })

  it('keeps the subscription when push alerts go off but swap alerts stay on', async () => {
    setSettings({ pushNotificationsEnabled: true, pushShowContent: true, swapPushMode: 'chain' })
    const save = renderPage()
    fireEvent.click(radio('off'))
    fireEvent.click(screen.getByText('settings.pushOffConfirmAction'))
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({ pushNotificationsEnabled: false }))
    expect(gateway.disable).not.toHaveBeenCalled()
  })

  it('does not offer a test notification or relay settings', () => {
    setSettings({ pushNotificationsEnabled: true })
    renderPage()
    expect(screen.queryByText('settings.pushNotificationsTest')).toBeNull()
    expect(screen.queryByText('settings.manageRelays')).toBeNull()
  })
})

describe('hide while the app is in use', () => {
  const toggle = () => screen.getByRole('switch', { name: 'settings.hideNotificationInForeground' })

  it('is on by default and saves a change', () => {
    setSettings({ hideNotificationInForeground: undefined })
    const save = renderPage()
    expect(toggle()).toBeChecked()
    fireEvent.click(toggle())
    expect(save).toHaveBeenCalledWith({ hideNotificationInForeground: false })
  })

  it('sits under the swap alerts row, with no section label between the two', () => {
    renderPage()
    const swapRow = screen.getByTestId('swap-push-mode-trigger')
    expect(swapRow.compareDocumentPosition(toggle()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText('settings.pushByKind')).toBeNull()
  })
})

describe('sheet headers', () => {
  it('the swap alerts sheet has its title on the left and a close button that closes it', () => {
    setSettings({ pushNotificationsEnabled: true, swapPushMode: 'reminder' })
    const save = renderPage()
    fireEvent.click(screen.getByTestId('swap-push-mode-trigger'))
    expect(screen.getByRole('heading', { name: 'settings.swapPushNotifications' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
    expect(screen.queryByRole('radiogroup', { name: 'settings.swapPushNotifications' })).toBeNull()
    expect(save).not.toHaveBeenCalled()
  })

  it('the turn-off sheet closes from its close button without turning anything off', () => {
    setSettings({ pushNotificationsEnabled: true, pushShowContent: true, swapPushMode: 'off' })
    const save = renderPage()
    fireEvent.click(screen.getByTestId('push-level-off'))
    expect(screen.getByRole('heading', { name: 'settings.pushOffConfirmTitle' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
    expect(screen.queryByText('settings.pushOffConfirmAction')).toBeNull()
    expect(save).not.toHaveBeenCalled()
    expect(gateway.disable).not.toHaveBeenCalled()
  })
})
