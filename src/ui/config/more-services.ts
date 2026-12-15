import type { ElementType } from 'react'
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

export const MORE_SERVICES: readonly MoreService[] = []

export function getVisibleMoreServices(services: readonly MoreService[] = MORE_SERVICES): MoreService[] {
  return services.filter((service) => service.enabled)
}
