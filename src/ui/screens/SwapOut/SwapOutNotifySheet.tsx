import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { useAppStore } from '@/store'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { DEFAULT_RELAYS } from '@/core/constants'
import type { SwapPushMode } from '@/core/types/wallet'
import { cn } from '@/ui/lib/utils'

/** Same three levels, in the same order, as the notification settings page. */
const LEVELS: readonly SwapPushMode[] = ['off', 'reminder', 'chain']

export interface SwapOutNotifySheetProps {
  isOpen: boolean
  /** Called once the choice is settled (applied, or failed with a toast): the sheet is not offered again. */
  onDone: () => void
  /** Same persistence path as the notification settings page. */
  saveSettings: (updates: Record<string, unknown>) => Promise<void>
}

export function SwapOutNotifySheet({ isOpen, onDone, saveSettings }: SwapOutNotifySheetProps) {
  const { t } = useTranslation()
  const gateway = useServiceRegistry().pushNotifications
  const relays = useAppStore((s) => s.settings.relays)
  const enabled = useAppStore((s) => s.settings.pushNotificationsEnabled ?? false)
  const current = useAppStore((s) => s.settings.swapPushMode ?? 'off')
  const addToast = useAppStore((s) => s.addToast)
  const [choice, setChoice] = useState<SwapPushMode>(current)
  const [busy, setBusy] = useState(false)
  const [confirmingOff, setConfirmingOff] = useState(false)

  const handleConfirm = useCallback(async () => {
    if (busy) return
    if (choice === 'off' && !confirmingOff) {
      // Last chance: nothing is saved until the user has read what opting out means.
      setConfirmingOff(true)
      return
    }
    setBusy(true)
    try {
      if (choice === 'off') {
        // Opting out never prompts for permission.
        await saveSettings({ swapPushMode: 'off' })
        // Nothing else needs the subscription any more.
        if (!enabled) await gateway.disable()
        return
      }
      if ((!enabled && current === 'off') || gateway.permission() !== 'granted') {
        // Watch the same relay set the gateway receives on, as the settings page does.
        const granted = await gateway.enable([...new Set([...DEFAULT_RELAYS, ...relays])])
        if (!granted) {
          addToast({ type: 'error', message: t('settings.pushNotificationsDenied'), duration: 4000 })
          return
        }
        await saveSettings({ swapPushMode: choice })
        addToast({ type: 'success', message: t('settings.pushNotificationsOn'), duration: 3000 })
        return
      }
      await saveSettings({ swapPushMode: choice })
    } catch (error) {
      console.warn('[push] swap notify choice failed:', error)
      addToast({ type: 'error', message: t('lock.errorOccurred'), duration: 4000 })
    } finally {
      setBusy(false)
      setConfirmingOff(false)
      onDone()
    }
  }, [busy, choice, confirmingOff, enabled, current, gateway, relays, saveSettings, addToast, t, onDone])

  return (
    <BottomSheet isOpen={isOpen} onClose={onDone} portal closeWhenCovered>
      {confirmingOff ? (
        <div className="px-5 pt-2 pb-app flex flex-col gap-4" data-testid="swap-out-notify-final">
          <div className="flex flex-col gap-1">
            <h2 className="text-subtitle font-semibold text-foreground">{t('swapOut.notify.finalTitle')}</h2>
            <p className="text-label text-foreground-muted leading-relaxed">{t('swapOut.notify.finalBody')}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Button variant="primary" size="lg" loading={busy} disabled={busy} onClick={() => void handleConfirm()}>
              {t('swapOut.notify.finalConfirm')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmingOff(false)}>
              {t('swapOut.notify.finalCancel')}
            </Button>
          </div>
        </div>
      ) : (
      <div className="px-5 pt-2 pb-app flex flex-col gap-4" data-testid="swap-out-notify">
        <div className="flex flex-col gap-1">
          <h2 className="text-subtitle font-semibold text-foreground">{t('swapOut.notify.title')}</h2>
          <p className="text-label text-foreground-muted leading-relaxed">{t('swapOut.notify.body')}</p>
        </div>

        <div role="radiogroup" aria-label={t('swapOut.notify.title')} className="flex flex-col gap-2">
          {LEVELS.map((level) => {
            const selected = choice === level
            return (
              <button
                key={level}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`swap-out-notify-${level}`}
                onClick={() => setChoice(level)}
                className={cn(
                  'w-full text-left rounded-card border px-3 py-2.5 transition-colors',
                  selected ? 'border-brand bg-brand/5' : 'border-border',
                )}
              >
                <span className="text-body font-medium">{t(`swapOut.notify.${level}`)}</span>
                <span className="block text-caption text-foreground-muted mt-0.5">
                  {t(`swapOut.notify.${level}Description`)}
                </span>
              </button>
            )
          })}
        </div>

        {/* Always rendered so the sheet keeps the same height for every choice; hidden (not removed) unless "none". */}
        <p
          className={cn(
            'rounded-card bg-foreground/[0.04] px-3 py-2.5 text-label text-foreground leading-relaxed',
            choice !== 'off' && 'invisible',
          )}
          aria-hidden={choice !== 'off' ? true : undefined}
          data-testid="swap-out-notify-off-warning"
        >
          {t('swapOut.notify.offWarning')}
        </p>

        <p className="text-caption text-foreground-muted" data-testid="swap-out-notify-hint">
          {t('swapOut.notify.changeLater')}
        </p>

        <Button variant="primary" size="lg" loading={busy} disabled={busy} onClick={() => void handleConfirm()}>
          {t('swapOut.notify.confirm')}
        </Button>
      </div>
      )}
    </BottomSheet>
  )
}
