/**
 * Wires the usage statistics collector. Inert (no listeners, no-op API) unless
 * the build has VITE_USAGE_STATS_ENDPOINT set; at runtime it additionally needs
 * settings.usageStats === true.
 */
import { useAppStore } from '@/store'
import { selectUsageStatsEnabled } from '@/store/selectors'
import { createUsageStatsService } from '@/core/services/usage-stats.service'
import type { UsageStatsUseCase } from '@/core/ports/driving/usage-stats.usecase'
import { createUsageStatsTransport, readUsageAppInfo } from '@/adapters/telemetry/usage-stats-transport'

const noop: UsageStatsUseCase = {
  startFlow() {},
  setStep() {},
  finishFlow() {},
  flush() {},
  sync() {},
}

let teardown: (() => void) | null = null

export function createUsageStats(
  endpoint: string = import.meta.env.VITE_USAGE_STATS_ENDPOINT ?? '',
): UsageStatsUseCase {
  teardown?.()
  teardown = null
  const url = endpoint.trim()
  if (!url) return noop

  const service = createUsageStatsService({
    transport: createUsageStatsTransport(url),
    isEnabled: () => selectUsageStatsEnabled(useAppStore.getState()),
    app: () => readUsageAppInfo(__APP_VERSION__, __ZAPPI_CHANNEL__, import.meta.env.DEV),
    now: () => performance.now(),
  })

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') service.flush('hidden')
  }
  const onPageHide = () => service.flush('pagehide')
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', onPageHide)
  const unsubscribe = useAppStore.subscribe(() => service.sync())

  teardown = () => {
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onPageHide)
    unsubscribe()
  }
  return service
}
