import { ServiceContext } from '@/ui/hooks/service-context-value'
import TransactionDetailScreen from '@/ui/screens/TransactionDetail/TransactionDetailScreen'
import type { ServiceRegistry } from '@/core/ports/driving/service-registry'
import type { SwapFeeCase } from './swap-fee-cases'

/** Any registry call resolves to nothing: the detail screen only needs mint names here. */
const noop = new Proxy(() => Promise.resolve(undefined), {
  get: (_target, prop) => (prop === 'then' ? undefined : noop),
  apply: () => Promise.resolve(undefined),
})

export function SwapFeePreview({ tx }: { tx: SwapFeeCase['tx'] }) {
  const services = new Proxy(
    {
      mintMetadata: {
        getMetadataForMints: async () => new Map(),
        subscribe: () => () => {},
        extractHostname: (url: string) => new URL(url).hostname,
        refresh: async () => undefined,
      },
    },
    { get: (target, prop) => (prop in target ? (target as never)[prop] : noop) },
  ) as unknown as ServiceRegistry
  return (
    <ServiceContext.Provider value={services}>
      <div
        className="relative mx-auto bg-background overflow-hidden"
        style={{ width: 'min(430px, 100vw)', height: '100dvh', transform: 'translateZ(0)' }}
      >
        <TransactionDetailScreen transaction={tx} onBack={() => {}} mintUrls={[tx.accountId]} />
      </div>
    </ServiceContext.Provider>
  )
}
