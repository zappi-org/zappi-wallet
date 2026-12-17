import type { ElementType } from 'react'
import { Bitcoin } from 'lucide-react'
import type { TranslationKey } from '@/i18n'
import type { Screen } from '@/ui/navigation/types'

/**
 * A service entry on the More screen. Each service PR adds one entry here and turns
 * its `enabled` on once the feature is shippable — unfinished services stay hidden.
 */
export interface MoreService {
  id: string
  titleKey: TranslationKey
  descKey: TranslationKey
  Icon: ElementType
  /** Standalone screen the row opens (never a Settings sub-page). */
  screen: Screen
  enabled: boolean
}

export const MORE_SERVICES: readonly MoreService[] = [
  {
    id: 'swap-out',
    titleKey: 'swapOut.entry',
    descKey: 'swapOut.entryHint',
    Icon: Bitcoin,
    screen: 'swap-out',
    enabled: true,
  },
]

/**
 * `availability` carries runtime facts (e.g. the swap-out provider is configured) keyed by service id;
 * a service with no entry is treated as available, so only the static `enabled` flag decides.
 */
export function getVisibleMoreServices(
  services: readonly MoreService[] = MORE_SERVICES,
  availability: Readonly<Record<string, boolean>> = {},
): MoreService[] {
  return services.filter((service) => service.enabled && (availability[service.id] ?? true))
}
