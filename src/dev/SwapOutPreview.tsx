import { ServiceContext } from '@/ui/hooks/service-context-value'
import { SwapOutFlow } from '@/ui/screens/SwapOut/SwapOutFlow'
import type { ServiceRegistry } from '@/core/ports/driving/service-registry'
import { ADDRESS, createFakeSwapOut, type Scenario } from './swap-out-fake'

export function SwapOutPreview({ scenario, speedMs }: { scenario: Scenario; speedMs: number }) {
  const services = {
    swapOut: createFakeSwapOut(scenario, speedMs),
    pushNotifications: { supported: false },
    mintMetadata: {
      getMetadataForMints: async () => new Map(),
      subscribe: () => () => {},
      extractHostname: (url: string) => new URL(url).hostname,
      refresh: async () => undefined,
    },
  } as unknown as ServiceRegistry

  return (
    <ServiceContext.Provider value={services}>
      {/* transform makes the flow's `fixed inset-0` resolve against this phone-sized frame */}
      <div
        className="relative mx-auto bg-background overflow-hidden"
        style={{ width: 'min(430px, 100vw)', height: '100dvh', transform: 'translateZ(0)' }}
      >
        <SwapOutFlow address={ADDRESS} onClose={() => window.location.reload()} />
      </div>
    </ServiceContext.Provider>
  )
}
