import type { TranslationKey } from '@/i18n'
import { useCallback, type ElementType } from 'react'
import { User, Lock, LifeBuoy, ChevronRight, Download, RefreshCw, LogOut } from 'lucide-react'
import { Cog6ToothIcon, WalletIcon } from '@heroicons/react/24/outline'
import { useTranslation } from 'react-i18next'
import { useAppStore, type UpdatePhase } from '@/store'
import { Button } from '@/ui/components/common/Button'
import { TEST_IDS, rowAttrs } from '@/ui/lib/test-ids'
import { checkForAppUpdate, updateSW } from '@/registerSW'
import { appBuildInfo } from '@/ui/utils/app-build-info'
import { ENABLE_LIGHTNING_ADDRESS_SETTINGS } from '@/ui/config/feature-flags'
import type { SettingsPage } from './SettingsScreen'
import { MoreServicesSection } from './MoreServicesSection'
import { getVisibleMoreServices, MORE_SERVICES, type MoreService } from '@/ui/config/more-services'
import type { Screen } from '@/ui/navigation/types'
import { useSwapOut } from '@/ui/hooks/use-swap-out'

interface SettingsMainListProps {
  onNavigate: (page: SettingsPage) => void
  onOpenLogout: () => void
  onOpenService?: (screen: Screen) => void
  /** Injectable for tests; defaults to the shipped (enabled) services. */
  services?: readonly MoreService[]
}

const categories: { Icon: ElementType; titleKey: TranslationKey; descKey: TranslationKey; page: SettingsPage }[] = [
  {
    Icon: User,
    titleKey: 'settings.profile',
    descKey: ENABLE_LIGHTNING_ADDRESS_SETTINGS ? 'settings.profileDesc' : 'settings.profileDescHiddenLightning',
    page: 'category-profile',
  },
  { Icon: Cog6ToothIcon, titleKey: 'settings.preferences', descKey: 'settings.preferencesDesc', page: 'category-preferences' },
  { Icon: Lock, titleKey: 'settings.security', descKey: 'settings.securityDesc', page: 'category-security' },
  { Icon: WalletIcon, titleKey: 'settings.walletManagement', descKey: 'settings.walletManagementDesc', page: 'category-wallet' },
  { Icon: LifeBuoy, titleKey: 'settings.customerSupport', descKey: 'settings.customerSupportDesc', page: 'support' },
]

const UPDATE_LABEL_KEY: Record<UpdatePhase, TranslationKey> = {
  idle: 'settings.checkForUpdates',
  checking: 'settings.updateChecking',
  installing: 'settings.updateInstalling',
}

export function SettingsMainList({
  onNavigate,
  onOpenLogout,
  onOpenService,
  services,
}: SettingsMainListProps) {
  const { t } = useTranslation()
  const { isEnabled: swapOutEnabled } = useSwapOut()
  const updateAvailable = useAppStore((s) => s.updateAvailable)
  const supportUnreadCount = useAppStore((s) => s.supportUnreadCount)
  const addToast = useAppStore((s) => s.addToast)
  // Global phase (owned by registerSW.ts): survives leaving this screen and
  // reflects browser-initiated background installs too.
  const updateCheckPhase = useAppStore((s) => s.updatePhase)
  const isUpdateBusy = updateCheckPhase !== 'idle'

  const handleCheckUpdate = useCallback(async () => {
    if (isUpdateBusy) return

    try {
      const result = await checkForAppUpdate()
      if (result === 'current') {
        addToast({ type: 'success', message: t('settings.updateCurrent') })
      } else if (result === 'unavailable') {
        addToast({ type: 'warning', message: t('settings.updateCheckUnavailable') })
      }
    } catch (error) {
      console.error('Failed to check for app update:', error)
      addToast({ type: 'error', message: t('settings.updateCheckFailed') })
    }
  }, [addToast, isUpdateBusy, t])

  const updateCheckLabel = t(UPDATE_LABEL_KEY[updateCheckPhase])

  return (
    <div className="flex-1 overflow-y-auto pb-app-nav">
      {onOpenService && (
        <MoreServicesSection services={services ?? getVisibleMoreServices(MORE_SERVICES, { 'swap-out': swapOutEnabled })} onOpenService={onOpenService} />
      )}

      {/* Category cards */}
      <div className="px-4 pt-4 flex flex-col gap-2.5">
        {categories.map(({ Icon, titleKey, descKey, page }) => {
          const badge = page === 'support' ? supportUnreadCount : 0
          return (
            <button
              key={page}
              onClick={() => onNavigate(page)}
              {...rowAttrs(TEST_IDS.settings.categoryRow, page)}
              className="w-full bg-background-card rounded-card px-4 py-4 flex items-center gap-3.5 active:scale-[0.98] active:opacity-80 transition-all text-left"
            >
              <Icon className="w-[22px] h-[22px] text-foreground-muted shrink-0" strokeWidth={1.8} />
              <div className="flex-1 min-w-0">
                <p className="text-body font-semibold text-foreground">{t(titleKey)}</p>
                <p className="text-caption text-foreground-muted mt-0.5 truncate">{t(descKey)}</p>
              </div>
              {badge > 0 && (
                <span className="min-w-5 h-5 px-1.5 rounded-full bg-accent-danger text-white text-label font-semibold flex items-center justify-center leading-none">
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
              <ChevronRight className="w-[18px] h-[18px] text-foreground-subtle shrink-0" strokeWidth={1.8} />
            </button>
          )
        })}
      </div>

      {/* App maintenance */}
      <div className="px-4 pt-8">
        {updateAvailable ? (
          <Button
            variant="brand"
            size="lg"
            onClick={() => updateSW()}
            icon={<Download className="size-4" />}
            className="w-full"
          >
            {t('settings.updateAvailable')}
          </Button>
        ) : (
          <Button
            variant="surface"
            size="lg"
            onClick={handleCheckUpdate}
            loading={isUpdateBusy}
            icon={<RefreshCw className="size-4" />}
            className="w-full"
          >
            {updateCheckLabel}
          </Button>
        )}
        <p className="text-center mt-4 text-overline font-medium text-foreground-muted/50 uppercase tracking-widest">
          {t('settings.version', { version: appBuildInfo.displayVersion })}
        </p>
        {/* A row, not a filled red button: the glass nav bar tints whatever scrolls behind it. */}
        <div className="mt-6 border-t border-border">
          <button
            type="button"
            onClick={onOpenLogout}
            data-testid={TEST_IDS.settings.logout}
            className="w-full flex items-center gap-3.5 px-1 py-4 text-left text-body font-semibold text-accent-danger active:opacity-70 transition-opacity"
          >
            <LogOut className="w-[22px] h-[22px] shrink-0" strokeWidth={1.8} />
            {t('settings.logout')}
          </button>
        </div>
      </div>
    </div>
  )
}
