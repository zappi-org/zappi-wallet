import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store'
import { Switch } from '@/ui/components/common/Switch'
import { UsageStatsSheet } from '@/ui/components/common/UsageStatsSheet'
import { useUsageStatsEnabled } from '@/ui/hooks/use-usage-stats'
import { SettingsDetailPage } from '../components/SettingsDetailPage'

interface PrivacySettingPageProps {
  onBack: () => void
  saveSettings: (updates: Record<string, unknown>) => Promise<void>
}

export function PrivacySettingPage({ onBack, saveSettings }: PrivacySettingPageProps) {
  const { t, i18n } = useTranslation()
  const wordBreak = i18n.language?.startsWith('ko') ? 'break-keep' : ''
  const senderPrivacyMode = useAppStore((s) => s.settings.senderPrivacyMode ?? false)

  const usageStats = useUsageStatsEnabled()
  const [infoOpen, setInfoOpen] = useState(false)

  const handleUsageStatsToggle = useCallback((enabled: boolean) => {
    saveSettings({ usageStats: enabled }).catch((e) => console.error('[UsageStats] Failed to save setting:', e))
  }, [saveSettings])

  const handleSenderToggle = useCallback((enabled: boolean) => {
    saveSettings({ senderPrivacyMode: enabled })
  }, [saveSettings])

  return (
    <SettingsDetailPage title={t('settings.privacy')} onBack={onBack}>
      {/* Sender privacy mode */}
      <div className="px-5 py-4 flex items-center justify-between border-b border-border">
        <div className="flex-1 mr-3">
          <p className="text-body font-medium">{t('settings.senderPrivacyMode')}</p>
          <p className="text-caption text-foreground-muted mt-0.5">{t('settings.senderPrivacyModeDescription')}</p>
        </div>
        <Switch checked={senderPrivacyMode} onChange={handleSenderToggle} />
      </div>

      {/* Usage statistics (opt-in) */}
      <div className={`px-5 py-4 border-b border-border ${wordBreak}`}>
        <div className="flex items-center justify-between">
          <div className="flex-1 mr-3">
            <p className="text-body font-medium">{t('usageStats.settingsLabel')}</p>
            <p className="text-caption text-foreground-muted mt-0.5">{t('usageStats.settingsDescription')}</p>
          </div>
          <Switch checked={usageStats} onChange={handleUsageStatsToggle} label={t('usageStats.settingsLabel')} />
        </div>
        <button
          type="button"
          onClick={() => setInfoOpen(true)}
          className="mt-3 text-caption font-medium text-brand underline underline-offset-2 active:opacity-60"
        >
          {t('usageStats.link')}
        </button>
        <UsageStatsSheet isOpen={infoOpen} mode="info" onClose={() => setInfoOpen(false)} />
      </div>
    </SettingsDetailPage>
  )
}
