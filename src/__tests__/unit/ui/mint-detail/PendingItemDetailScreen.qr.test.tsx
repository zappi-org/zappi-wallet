import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

// QRCodeDisplay pulls in bc-ur/cborg (no jsdom-resolvable "main" export) —
// surface its `value` prop instead, same pattern as TokenQrModal.test.tsx.
vi.mock('@/ui/components/common/QRCodeDisplay', () => ({
  QRCodeDisplay: ({ value }: { value: string }) => <div data-testid="qr-value">{value}</div>,
}))

// Not expired/fulfilled — the request stays open for the QR interaction below.
const createMockRegistry = () =>
  createBaseRegistry({
    pendingItems: { checkEffectiveExpiry: vi.fn().mockResolvedValue('alive'), expireById: vi.fn().mockResolvedValue(undefined) },
  })

describe('PendingItemDetailScreen — chip QR reflects a late-arriving invoice', () => {
  it('adds the lightning tab once the async invoice resolves, without resetting the active tab', async () => {
    const registry = createMockRegistry()
    const user = userEvent.setup()

    let resolveQuote: (value: { state: string; request?: string }) => void = () => {}
    const onCheckQuote = vi.fn(
      () => new Promise<{ state: string; request?: string }>((resolve) => { resolveQuote = resolve }),
    )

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
          details: {
            quoteId: 'quote-1',
            invoice: '', // orphan quote — no invoice yet, fetched async below
            bip321Uri: 'bitcoin:bc1unified?lightning=...',
            ecashRequest: 'creqBcashu...',
          },
        }}
        onBack={vi.fn()}
        callbacks={{ onCheckQuote }}
      />,
      { wrapper },
    )

    await user.click(screen.getByRole('button', { name: 'QR' }))

    // Only the unified + cashu tabs before the invoice resolves.
    await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(2))

    await user.click(screen.getByRole('tab', { name: 'receive.qr.protocols.cashu' }))
    await waitFor(() => expect(screen.getByTestId('qr-value')).toHaveTextContent('creqBcashu...'))

    resolveQuote({ state: 'UNPAID', request: 'lnbc1lateinvoice...' })

    // The lightning tab appears without the sheet closing or resetting...
    await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(3))
    expect(screen.getByRole('tab', { name: 'receive.qr.protocols.lightning' })).toBeInTheDocument()
    // ...and the user's current selection (cashu) is left alone.
    expect(screen.getByTestId('qr-value')).toHaveTextContent('creqBcashu...')
  })
})
