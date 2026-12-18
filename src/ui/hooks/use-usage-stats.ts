import { useAppStore } from '@/store'
import { selectUsageStatsEnabled } from '@/store/selectors'

/** True only when the user explicitly opted in (undefined and false both read as off). */
export function useUsageStatsEnabled(): boolean {
  return useAppStore(selectUsageStatsEnabled)
}
