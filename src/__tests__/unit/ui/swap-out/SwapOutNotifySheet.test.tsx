import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SwapOutNotifySheet } from '@/ui/screens/SwapOut/SwapOutNotifySheet'
import { ServiceContext } from '@/ui/hooks/service-context-value'
import { useAppStore } from '@/store'
import { createMockRegistry } from '@/__tests__/mocks'
import { createPushGatewayMock } from '@/__tests__/helpers/push.mock'
import { isSwapOutNotifySeen, setSwapOutNotifySeen } from '@/ui/utils/swap-out-notify'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) =>
    isOpen ? <div>{children}</div> : null,
}))

function setup(gatewayOverrides = {}) {
  const gateway = createPushGatewayMock(gatewayOverrides)
  const registry = createMockRegistry({ pushNotifications: gateway as never })
  const saveSettings = vi.fn().mockResolvedValue(undefined)
  const onDone = vi.fn()
  render(
    <ServiceContext.Provider value={registry}>
      <SwapOutNotifySheet isOpen saveSettings={saveSettings} onDone={onDone} />
    </ServiceContext.Provider>,
  )
  return { gateway, saveSettings, onDone }
}

const pick = (level: string) => fireEvent.click(screen.getByTestId(`swap-out-notify-${level}`))
const confirm = () => act(async () => { fireEvent.click(screen.getByText('swapOut.notify.confirm')) })

describe('SwapOutNotifySheet', () => {
  beforeEach(() => {
    useAppStore.setState((s) => ({
      settings: { ...s.settings, pushNotificationsEnabled: false, swapPushMode: 'off' },
      toasts: [],
    }))
  })

  it('shows the three levels and where to change them later', () => {
    setup()
    for (const level of ['off', 'reminder', 'chain']) {
      expect(screen.getByTestId(`swap-out-notify-${level}`)).toBeInTheDocument()
    }
    expect(screen.getByTestId('swap-out-notify-hint')).toHaveTextContent('swapOut.notify.changeLater')
  })

  it('explains the refund risk only while none is selected, reserving its space otherwise', () => {
    setup()
    const warning = () => screen.getByTestId('swap-out-notify-off-warning')
    expect(warning()).not.toHaveAttribute('aria-hidden')
    expect(warning()).not.toHaveClass('invisible')
    for (const level of ['reminder', 'chain']) {
      pick(level)
      // Still in the layout (fixed sheet height) but hidden from sight and assistive tech.
      expect(warning()).toHaveAttribute('aria-hidden', 'true')
      expect(warning()).toHaveClass('invisible')
    }
    pick('off')
    expect(warning()).not.toHaveAttribute('aria-hidden')
    expect(warning()).not.toHaveClass('invisible')
  })

  it('none asks for a final confirmation and saves nothing until it is confirmed', async () => {
    const { saveSettings, onDone } = setup()
    pick('off')
    await confirm()
    expect(screen.getByTestId('swap-out-notify-final')).toBeInTheDocument()
    expect(saveSettings).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('cancelling the final confirmation returns to the options without saving', async () => {
    const { saveSettings, onDone } = setup()
    pick('off')
    await confirm()
    fireEvent.click(screen.getByText('swapOut.notify.finalCancel'))
    expect(screen.queryByTestId('swap-out-notify-final')).toBeNull()
    expect(screen.getByTestId('swap-out-notify-off')).toBeInTheDocument()
    expect(saveSettings).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('none saves off without asking for permission once finally confirmed', async () => {
    const { gateway, saveSettings, onDone } = setup()
    pick('off')
    await confirm()
    await act(async () => { fireEvent.click(screen.getByText('swapOut.notify.finalConfirm')) })
    expect(gateway.enable).not.toHaveBeenCalled()
    expect(saveSettings).toHaveBeenCalledWith({ swapPushMode: 'off' })
    expect(onDone).toHaveBeenCalled()
  })

  it.each(['reminder', 'chain'] as const)('%s asks for permission and saves the level with push on', async (level) => {
    const { gateway, saveSettings } = setup()
    pick(level)
    await confirm()
    expect(gateway.enable).toHaveBeenCalledTimes(1)
    expect(saveSettings).toHaveBeenCalledWith({ pushNotificationsEnabled: true, swapPushMode: level })
  })

  it('does not save the level when permission is denied, and says so', async () => {
    const { saveSettings, onDone } = setup({ enable: vi.fn().mockResolvedValue(false) })
    pick('chain')
    await confirm()
    expect(saveSettings).not.toHaveBeenCalled()
    expect(useAppStore.getState().toasts.some((t) => t.message === 'settings.pushNotificationsDenied')).toBe(true)
    expect(onDone).toHaveBeenCalled()
  })

  it('skips the prompt when notifications are already on and granted', async () => {
    useAppStore.setState((s) => ({ settings: { ...s.settings, pushNotificationsEnabled: true } }))
    const { gateway, saveSettings } = setup()
    pick('reminder')
    await confirm()
    expect(gateway.enable).not.toHaveBeenCalled()
    expect(saveSettings).toHaveBeenCalledWith({ swapPushMode: 'reminder' })
  })

  it('reports an unexpected failure with a toast', async () => {
    const { saveSettings } = setup({ enable: vi.fn().mockRejectedValue(new Error('boom')) })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    pick('chain')
    await confirm()
    expect(saveSettings).not.toHaveBeenCalled()
    expect(useAppStore.getState().toasts.some((t) => t.message === 'lock.errorOccurred')).toBe(true)
  })
})

describe('swap-out notify seen flag', () => {
  it('is unset by default and round-trips', () => {
    setSwapOutNotifySeen(false)
    expect(isSwapOutNotifySeen()).toBe(false)
    setSwapOutNotifySeen(true)
    expect(isSwapOutNotifySeen()).toBe(true)
    setSwapOutNotifySeen(false)
    expect(isSwapOutNotifySeen()).toBe(false)
  })
})
