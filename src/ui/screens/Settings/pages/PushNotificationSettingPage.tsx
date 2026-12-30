import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore, type Toast } from '@/store'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { DEFAULT_RELAYS } from '@/core/constants'
import { ChevronRight } from 'lucide-react'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Switch } from '@/ui/components/common/Switch'
import { Button } from '@/ui/components/common/Button'
import { ContactSheetHeader } from '@/ui/screens/Contacts/ContactSheetHeader'
import { cn } from '@/ui/lib/utils'
import type { SwapPushMode } from '@/core/types/wallet'
import { SettingsDetailPage } from '../components/SettingsDetailPage'
import type { PushDevToolsAdapter } from '@/adapters/runtime/push-dev-tools.adapter'
import { PUSH_LABEL_TITLE, PUSH_LABEL_ZAPPI_NIP_17, type PushDevOptions } from '@/adapters/runtime/web-push.adapter'

const SWAP_PUSH_MODES: readonly SwapPushMode[] = ['chain', 'reminder', 'off']

/** What a push shows: friends' names and amounts, the plain wording for everyone, or no push at all. */
type PushLevel = 'content' | 'hidden' | 'off'
const PUSH_LEVELS: readonly PushLevel[] = ['content', 'hidden', 'off']

interface PushNotificationSettingPageProps {
  onBack: () => void
  saveSettings: (updates: Record<string, unknown>) => Promise<void>
}

export function PushNotificationSettingPage({
  onBack,
  saveSettings,
}: PushNotificationSettingPageProps) {
  const { t } = useTranslation()
  const registry = useServiceRegistry()
  const gateway = registry.pushNotifications
  const relays = useAppStore((s) => s.settings.relays)
  const enabled = useAppStore((s) => s.settings.pushNotificationsEnabled ?? false)
  const showContent = useAppStore((s) => s.settings.pushShowContent ?? true)
  const hideInForeground = useAppStore((s) => s.settings.hideNotificationInForeground ?? true)
  const swapPushMode = useAppStore((s) => s.settings.swapPushMode ?? 'off')
  const addToast = useAppStore((s) => s.addToast)

  const [busy, setBusy] = useState(false)
  const [modeSheetOpen, setModeSheetOpen] = useState(false)
  const [offSheetOpen, setOffSheetOpen] = useState(false)
  // Picker choice before it is confirmed; dismissing the sheet drops it.
  const [draftMode, setDraftMode] = useState<SwapPushMode>(swapPushMode)
  const [permission, setPermission] = useState(() => gateway.permission())

  /** Turns the push subscription on (asks for permission). False when it could not be turned on. */
  const subscribe = useCallback(async () => {
    // Watch the same relay set the gateway receives on, not just settings
    const result = await gateway.enableDetailed([...new Set([...DEFAULT_RELAYS, ...relays])])
    setPermission(gateway.permission())
    if (result === 'ok') return true
    addToast({
      type: 'error',
      message: t(result === 'denied' ? 'settings.pushNotificationsDenied' : 'settings.pushNotificationsFailed'),
      duration: 4000,
    })
    return false
  }, [gateway, relays, addToast, t])

  // Push alerts and swap alerts are chosen apart; the subscription stays while either is on.
  const swapOn = swapPushMode !== 'off'

  const handleLevel = useCallback(
    async (next: PushLevel) => {
      if (busy) return
      if (next === 'off') {
        setOffSheetOpen(true)
        return
      }
      setBusy(true)
      try {
        if (!enabled) {
          if (!swapOn && !(await subscribe())) return
          await saveSettings({ pushNotificationsEnabled: true, pushShowContent: next === 'content' })
          addToast({ type: 'success', message: t('settings.pushNotificationsOn'), duration: 3000 })
        } else {
          await saveSettings({ pushShowContent: next === 'content' })
        }
      } catch (error) {
        console.warn('[push] level change failed:', error)
        addToast({ type: 'error', message: t('lock.errorOccurred'), duration: 4000 })
      } finally {
        setBusy(false)
      }
    },
    [busy, enabled, swapOn, subscribe, saveSettings, addToast, t],
  )

  const handleConfirmOff = useCallback(async () => {
    setOffSheetOpen(false)
    setBusy(true)
    try {
      if (!swapOn) {
        await gateway.disable()
        setPermission(gateway.permission())
      }
      await saveSettings({ pushNotificationsEnabled: false })
    } catch (error) {
      console.warn('[push] turning off failed:', error)
      addToast({ type: 'error', message: t('lock.errorOccurred'), duration: 4000 })
    } finally {
      setBusy(false)
    }
  }, [gateway, swapOn, saveSettings, addToast, t])

  const handleConfirmMode = useCallback(async () => {
    setModeSheetOpen(false)
    if (draftMode === swapPushMode) return
    setBusy(true)
    try {
      if (draftMode !== 'off' && !enabled && !swapOn && !(await subscribe())) return
      await saveSettings({ swapPushMode: draftMode })
      if (draftMode === 'off' && !enabled) {
        await gateway.disable()
        setPermission(gateway.permission())
      }
    } catch (error) {
      console.warn('[push] swap alert change failed:', error)
      addToast({ type: 'error', message: t('lock.errorOccurred'), duration: 4000 })
    } finally {
      setBusy(false)
    }
  }, [draftMode, swapPushMode, enabled, swapOn, subscribe, gateway, saveSettings, addToast, t])

  const supported = gateway.supported
  const modeDisabled = !supported || busy
  const denied = supported && permission === 'denied'
  const level: PushLevel = !enabled ? 'off' : showContent ? 'content' : 'hidden'

  return (
    <SettingsDetailPage title={t('settings.pushNotifications')} onBack={onBack}>
      <div className="px-5 pt-4 pb-4 flex flex-col gap-2 border-b border-border">
        <p className="text-caption text-foreground-muted">{t('settings.pushVisibility')}</p>
        <div role="radiogroup" aria-label={t('settings.pushVisibility')} className="flex flex-col gap-2">
          {PUSH_LEVELS.map((value) => {
            const selected = level === value
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={!supported || busy}
                data-testid={`push-level-${value}`}
                onClick={() => void handleLevel(value)}
                className={cn(
                  'w-full min-h-11 flex items-start gap-3 text-left rounded-card px-3 py-3 transition-colors disabled:opacity-50',
                  selected ? 'border-2 border-brand bg-brand/5' : 'border border-border',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'mt-0.5 w-[18px] h-[18px] shrink-0 rounded-full border-2 flex items-center justify-center',
                    selected ? 'border-brand' : 'border-border',
                  )}
                >
                  {selected && <span className="w-[9px] h-[9px] rounded-full bg-brand" />}
                </span>
                <span className="flex-1">
                  <span className="block text-body font-medium">{t(`settings.pushLevel.${value}`)}</span>
                  <span className="block text-caption text-foreground-muted mt-0.5">
                    {t(`settings.pushLevel.${value}Description`)}
                  </span>
                </span>
              </button>
            )
          })}
        </div>

        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={modeSheetOpen}
          disabled={modeDisabled}
          onClick={() => {
            setDraftMode(swapPushMode)
            setModeSheetOpen(true)
          }}
          data-testid="swap-push-mode-trigger"
          className={cn(
            'w-full min-h-12 flex items-center justify-between gap-2 rounded-card border border-border px-4 py-3 text-left transition-colors',
            modeDisabled && 'opacity-50 cursor-not-allowed',
          )}
        >
          <span className="text-body font-medium">{t('settings.swapPushNotifications')}</span>
          <span className="flex items-center gap-1 text-caption text-foreground-muted">
            {t(`settings.swapPushMode.${swapPushMode}`)}
            <ChevronRight className="w-4 h-4 shrink-0" strokeWidth={1.8} />
          </span>
        </button>

        <div className="rounded-card border border-border px-4 py-3 flex items-center gap-2.5">
          <div className="flex-1">
            <p className="text-body font-medium">{t('settings.hideNotificationInForeground')}</p>
            <p className="text-caption text-foreground-muted mt-0.5">
              {t('settings.hideNotificationInForegroundDescription')}
            </p>
          </div>
          <Switch
            checked={hideInForeground}
            disabled={!supported}
            label={t('settings.hideNotificationInForeground')}
            onChange={(next) => void saveSettings({ hideNotificationInForeground: next })}
          />
        </div>
      </div>

      <BottomSheet
        isOpen={modeSheetOpen}
        onClose={() => setModeSheetOpen(false)}
        ariaLabelledBy="swap-push-title"
        portal
        closeWhenCovered
      >
        <ContactSheetHeader
          id="swap-push-title"
          title={t('settings.swapPushNotifications')}
          onClose={() => setModeSheetOpen(false)}
        />
        <div role="radiogroup" aria-label={t('settings.swapPushNotifications')} className="px-5 pt-2 pb-app flex flex-col gap-2">
          {SWAP_PUSH_MODES.map((mode) => {
            const selected = draftMode === mode
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`swap-push-mode-${mode}`}
                onClick={() => setDraftMode(mode)}
                className={cn(
                  'w-full min-h-11 text-left rounded-card border px-3 py-2.5 transition-colors',
                  selected ? 'border-brand bg-brand/5' : 'border-border',
                )}
              >
                <span className="text-body font-medium">{t(`settings.swapPushMode.${mode}`)}</span>
                <span className="block text-caption text-foreground-muted mt-0.5">
                  {t(`settings.swapPushMode.${mode}Description`)}
                </span>
              </button>
            )
          })}
          <Button variant="primary" size="lg" className="mt-2" onClick={() => void handleConfirmMode()}>
            {t('common.confirm')}
          </Button>
        </div>
      </BottomSheet>

      <BottomSheet
        isOpen={offSheetOpen}
        onClose={() => setOffSheetOpen(false)}
        ariaLabelledBy="push-off-title"
        portal
        closeWhenCovered
      >
        <ContactSheetHeader
          id="push-off-title"
          title={t('settings.pushOffConfirmTitle')}
          onClose={() => setOffSheetOpen(false)}
        />
        <div className="px-5 pt-2 pb-app flex flex-col gap-3">
          <p className="text-body text-foreground-muted">{t('settings.pushOffConfirmBody')}</p>
          <Button variant="primary" size="lg" onClick={() => void handleConfirmOff()}>
            {t('settings.pushOffConfirmAction')}
          </Button>
          <Button variant="secondary" size="lg" onClick={() => setOffSheetOpen(false)}>
            {t('common.cancel')}
          </Button>
        </div>
      </BottomSheet>

      {!supported && (
        <p className="px-5 py-3 text-caption text-foreground-muted">
          {t('settings.pushNotificationsUnsupported')}
        </p>
      )}

      {denied && (
        <p className="px-5 py-3 text-caption text-accent-danger">
          {t('settings.pushNotificationsDenied')}
        </p>
      )}

      {registry.pushDevTools && (
        <PushDevToolsSection tools={registry.pushDevTools} relays={relays} addToast={addToast} />
      )}
    </SettingsDetailPage>
  )
}

function PushDevToolsSection({
  tools,
  relays,
  addToast,
}: {
  tools: PushDevToolsAdapter
  relays: string[]
  addToast: (toast: Omit<Toast, 'id'>) => void
}) {
  const [busy, setBusy] = useState(false)
  const [label, setLabel] = useState(PUSH_LABEL_ZAPPI_NIP_17)
  const [title, setTitle] = useState(PUSH_LABEL_TITLE)
  const [modeIndex, setModeIndex] = useState(0)
  const [subscription, setSubscription] = useState('')
  // Dev tools must register/publish on the same relay set the gateway receives on
  const watchRelays = [...new Set([...DEFAULT_RELAYS, ...relays])]

  const modes: { name: string; opts: PushDevOptions }[] = [
    { name: '난독화 + 해제 (토큰 → 타이틀)', opts: {} },
    { name: '난독화 + 해제 안 함 (페이로드 그대로)', opts: { obfuscate: true, store: false } },
    { name: '난독화 안 함 (평문 메시지)', opts: { obfuscate: false } },
  ]
  const devOpts: PushDevOptions = { ...modes[modeIndex].opts, label: label.trim(), title: title.trim() }

  const run = useCallback(
    async (label: string, action: () => Promise<unknown>) => {
      if (busy) return
      setBusy(true)
      try {
        const result = await action()
        addToast({
          type: result === false ? 'error' : 'success',
          message: `dev: ${label} ${result === false ? 'failed' : 'ok'}`,
          duration: 3000,
        })
      } catch (error) {
        console.warn(`[push-dev] ${label} failed:`, error)
        addToast({
          type: 'error',
          message: `dev: ${label} failed — ${error instanceof Error ? error.message : String(error)}`,
          duration: 4000,
        })
      } finally {
        setBusy(false)
      }
    },
    [busy, addToast],
  )

  return (
    <div className="mt-2 px-5 py-4 border-t border-border">
      <p className="text-caption font-semibold text-foreground-muted mb-2">
        DEV — push wake-up chain
      </p>
      <p className="text-caption text-foreground-muted break-all mb-1">
        relays: {watchRelays.length > 0 ? watchRelays.join(', ') : '(none — server default)'}
      </p>
      <p className="text-caption text-foreground-muted break-all mb-3">
        audit: <code>{tools.inboxPub()}</code>
      </p>
      <div className="flex flex-col gap-2 mb-3">
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="payload message (label)"
          className="w-full px-3 py-2 rounded-xl bg-background border border-border text-caption focus:outline-none focus:ring-1 focus:ring-primary"
        />
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="알림 타이틀 (난독화+해제 모드에서만 사용, 서버엔 안 감)"
          className="w-full px-3 py-2 rounded-xl bg-background border border-border text-caption focus:outline-none focus:ring-1 focus:ring-primary"
        />
        <select
          value={modeIndex}
          onChange={(e) => setModeIndex(Number(e.target.value))}
          className="w-full px-3 py-2 rounded-xl bg-background border border-border text-caption focus:outline-none focus:ring-1 focus:ring-primary"
        >
          {modes.map((m, i) => (
            <option key={m.name} value={i}>
              {m.name}
            </option>
          ))}
        </select>
        <p className="text-[11px] leading-snug text-foreground-muted break-all">
          테스트: 같은 기기에서 발행해도 foreground면 앱이 표시한다 (앱 사용 중 숨기기 꺼야 보임).
          기대 결과 — 해제: 설정한 타이틀, 미해제: 토큰 그대로, 평문: 라벨, 레거시/무메시지: "알림".
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() =>
            run('register', () => {
              if (!label.trim()) throw new Error('label is empty')
              return tools.register(watchRelays, devOpts)
            })
          }
        >
          등록
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() =>
            run('subscription', async () => {
              setSubscription(JSON.stringify(await tools.serverSubscription(), null, 2))
              return true
            })
          }
        >
          구독 조회
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() =>
            run('local map', async () => {
              setSubscription(JSON.stringify(await tools.localLabelMap(), null, 2))
              return true
            })
          }
        >
          로컬 해석 조회
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => run('unregister', () => tools.unregister())}
        >
          해제
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => run('publish 1059', () => tools.publishSelfGiftWrap(watchRelays))}
        >
          self 1059 발행
        </Button>
      </div>
      <textarea
        readOnly
        value={subscription}
        placeholder="'구독 조회' = 서버 등록 (filter/push/relays/message), '로컬 해석 조회' = 해석 맵 — mode 1이면 현재 토큰의 title이 null이어야 함·정상) — title null 또는 부재면 raw 표시"
        rows={5}
        className="w-full mt-3 px-3 py-2 rounded-xl bg-background border border-border text-caption font-mono break-all focus:outline-none focus:ring-1 focus:ring-primary"
      />
    </div>
  )
}
