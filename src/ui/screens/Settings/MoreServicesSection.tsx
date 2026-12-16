import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { TEST_IDS, rowAttrs } from '@/ui/lib/test-ids'
import type { MoreService } from '@/ui/config/more-services'
import type { Screen } from '@/ui/navigation/types'

interface MoreServicesSectionProps {
  services: readonly MoreService[]
  onOpenService: (screen: Screen) => void
}

/** Services block at the top of the More screen. Renders nothing while no service is enabled. */
export function MoreServicesSection({ services, onOpenService }: MoreServicesSectionProps) {
  const { t } = useTranslation()
  if (services.length === 0) return null

  return (
    <section className="px-4 pt-4">
      <h2 className="px-1 pb-2 text-label font-semibold text-foreground-muted">{t('more.services')}</h2>
      <div className="flex flex-col gap-2.5">
        {services.map(({ id, Icon, titleKey, descKey, screen }) => (
          <button
            key={id}
            type="button"
            onClick={() => onOpenService(screen)}
            {...rowAttrs(TEST_IDS.more.serviceRow, id)}
            className="w-full bg-background-card rounded-card px-4 py-4 flex items-center gap-3.5 active:scale-[0.98] active:opacity-80 transition-all text-left"
          >
            <Icon className="w-[22px] h-[22px] text-foreground-muted shrink-0" strokeWidth={1.8} />
            <div className="flex-1 min-w-0">
              <p className="text-body font-semibold text-foreground">{t(titleKey)}</p>
              <p className="text-caption text-foreground-muted mt-0.5 line-clamp-2 [word-break:keep-all]">{t(descKey)}</p>
            </div>
            <ChevronRight className="w-[18px] h-[18px] text-foreground-subtle shrink-0" strokeWidth={1.8} />
          </button>
        ))}
      </div>
      <h2 className="px-1 pt-6 text-label font-semibold text-foreground-muted">{t('more.settings')}</h2>
    </section>
  )
}
