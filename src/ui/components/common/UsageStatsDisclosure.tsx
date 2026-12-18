import { CheckCircle2, Lock } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const SENT_KEYS = ['step', 'outcome', 'errorCode', 'appInfo', 'duration'] as const
const NOT_SENT_KEYS = ['amounts', 'mints', 'keys', 'addresses', 'balances', 'unlock', 'errorText', 'ip'] as const

/** The "what is sent / never sent" lists. Single source of copy for onboarding, the one-time prompt and Settings. */
export function UsageStatsDisclosure() {
  const { t, i18n } = useTranslation()
  const wordBreak = i18n.language?.startsWith('ko') ? 'break-keep' : ''
  return (
    <div className={`space-y-4 text-left ${wordBreak}`}>
      <section>
        <h3 className="text-label font-semibold text-foreground mb-1.5">{t('usageStats.sentTitle')}</h3>
        <ul className="list-none space-y-2 text-caption text-foreground-muted">
          {SENT_KEYS.map((k) => (
            <li key={k} className="flex items-start gap-2.5">
              <CheckCircle2 data-testid="usage-stats-icon-sent" aria-hidden="true" className="w-5 h-5 shrink-0 text-accent-success" />
              <span>{t(`usageStats.sent.${k}`)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3 className="text-label font-semibold text-foreground mb-1.5">{t('usageStats.notSentTitle')}</h3>
        <ul className="list-none space-y-2 text-caption text-foreground-muted">
          {NOT_SENT_KEYS.map((k) => (
            <li key={k} className="flex items-start gap-2.5">
              <Lock data-testid="usage-stats-icon-never" aria-hidden="true" className="w-5 h-5 shrink-0 text-foreground-muted" />
              <span>{t(`usageStats.notSent.${k}`)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
