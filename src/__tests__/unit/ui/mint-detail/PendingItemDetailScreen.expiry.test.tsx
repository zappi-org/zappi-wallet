import { render, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PendingItemDetailScreen } from '@/ui/screens/MintDetail/PendingItemDetailScreen'
import { ServiceProvider } from '@/ui/hooks/service-context'
import { createMockRegistry as createBaseRegistry } from '@/__tests__/mocks'
import type { ReactNode } from 'react'

const addToast = vi.fn()

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
}))

vi.mock('@/store', () => ({
  useAppStore: (selector: (state: { addToast: typeof addToast }) => unknown) => selector({ addToast }),
}))

vi.mock('@/ui/hooks', () => ({
  useMintMetadata: () => ({ getDisplayName: () => 'Mint' }),
}))

vi.mock('@/utils/format', () => ({
  useFormatSats: () => (amount: number) => `${amount}`,
  useFormatFiat: () => () => null,
  getLocaleCode: () => 'en-US',
}))

vi.mock('@/ui/components/common/QRCodeDisplay', () => ({
  QRCodeDisplay: () => null,
}))

const createMockRegistry = () =>
  createBaseRegistry({
    pendingItems: { checkEffectiveExpiry: vi.fn().mockResolvedValue('expired'), expireById: vi.fn().mockResolvedValue(undefined) },
  })

describe('PendingItemDetailScreen expiry cleanup', () => {
  it('auto-removes expired pending requests on mount', async () => {
    const registry = createMockRegistry()
    const onBack = vi.fn()
    const onItemRemoved = vi.fn()

    const wrapper = ({ children }: { children: ReactNode }) => (
      <ServiceProvider registry={registry}>{children}</ServiceProvider>
    )

    render(
      <PendingItemDetailScreen
        item={{
          id: 'receive-request-1',
          direction: 'receive',
          kind: 'request',
          amount: 1000,
          accountId: 'https://mint.test',
          createdAt: Date.now(),
          expiresAt: Date.now() + 60_000,
          details: {
            quoteId: 'quote-1',
            invoice: 'lnbc1000n1...',
          },
        }}
        onBack={onBack}
        onItemRemoved={onItemRemoved}
      />,
      { wrapper },
    )

    await waitFor(() => {
      expect(registry.pendingItems.checkEffectiveExpiry).toHaveBeenCalledWith('receive-request-1')
      expect(registry.pendingItems.expireById).toHaveBeenCalledWith('receive-request-1')
      expect(onItemRemoved).toHaveBeenCalled()
      expect(onBack).toHaveBeenCalled()
      expect(addToast).toHaveBeenCalledWith({
        type: 'info',
        message: 'pending.expiredRemoved',
        duration: 2500,
      })
    })
  })
})
