import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { SwapOutAmountStep } from '@/ui/screens/SwapOut/SwapOutAmountStep'
import type { PayoutFormValues } from '@/ui/screens/SwapOut/payout-form'
import type { SwapOutOffer } from '@/core/ports/driving/swap-out.usecase'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key,
    i18n: { language: 'en' },
  }),
}))

// The scanner delivers the decoded QR text; the modal is replaced by buttons that deliver fixed texts.
let scanned: string[] = []
vi.mock('@/ui/components/common/QrScannerModal', () => ({
  QrScannerModal: ({ isOpen, onScan }: { isOpen: boolean; onScan: (text: string) => void }) =>
    isOpen ? (
      <div data-testid="scanner">
        {scanned.map((text, i) => (
          <button key={i} data-testid={`deliver-${i}`} onClick={() => onScan(text)} />
        ))}
      </div>
    ) : null,
}))

const OFFER: SwapOutOffer = {
  offerId: 'offer',
  identifier: 'npub1provider',
  feePercent: 0.1,
  networkFee: 300,
  payoutFeeRate: 2,
  payoutFeeEstimate: 272,
  minAmount: 20000,
  maxAmount: 1000000,
  seenAt: 1,
}

const SEGWIT = 'bc1q50rtrmj2f8vl9tem8qpfw36ylw5jg9j29e5za5'
const TAPROOT = 'bc1pw53jtgez0wf69n06fchp0ctk48620zdscnrj8heh86wykp9mv20qya3c8w'

function Harness() {
  const [values, setValues] = useState<PayoutFormValues>({
    amountText: '',
    amountSide: 'send',
    address: '',
  })
  return (
    <SwapOutAmountStep
      offer={OFFER}
      values={values}
      onChange={setValues}
      mintUrl="https://mint.example.com"
      mintName="Mint"
      mintIconUrl={null}
      spendable={500000}
      onOpenMintSelect={() => {}}
      quoting={false}
      error={null}
      onQuote={() => {}}
      onBack={() => {}}
    />
  )
}

function scan(text: string) {
  scanned = [text]
  render(<Harness />)
  fireEvent.click(screen.getByLabelText('scanner.title'))
  fireEvent.click(screen.getByTestId('deliver-0'))
  return {
    address: (screen.getByTestId('swap-out-address') as HTMLTextAreaElement).value,
    amount: (screen.getByTestId('swap-out-send-amount') as HTMLInputElement).value,
    quoteLabel: screen.getByTestId('swap-out-get-quote').textContent,
    scannerOpen: screen.queryByTestId('scanner') !== null,
  }
}

describe.each([
  ['native segwit (bc1q)', SEGWIT],
  ['taproot (bc1p)', TAPROOT],
])('SwapOutAmountStep scan of a %s address', (_name, address) => {
  it.each([
    ['plain lowercase', address],
    ['plain uppercase', address.toUpperCase()],
    ['plain with trailing newline', `${address}\n`],
    ['bitcoin: URI', `bitcoin:${address}`],
    ['BITCOIN: URI, uppercase', `BITCOIN:${address.toUpperCase()}`],
  ])('fills the address from a %s QR', (_shape, text) => {
    const result = scan(text)
    expect(result.address).toBe(address)
    expect(result.scannerOpen).toBe(false)
    expect(result.amount).toBe('')
    expect(result.quoteLabel).not.toBe('swapOut.form.invalidAddress')
  })

  it.each([
    ['lowercase URI with amount', `bitcoin:${address}?amount=0.0005`],
    ['lowercase URI with amount, label and message', `bitcoin:${address}?amount=0.0005&label=Zappi&message=hi`],
    ['uppercase URI with amount', `BITCOIN:${address.toUpperCase()}?AMOUNT=0.0005`],
    ['uppercase scheme and address, lowercase amount', `BITCOIN:${address.toUpperCase()}?amount=0.0005`],
  ])('fills the address and the amount from a %s QR', (_shape, text) => {
    const result = scan(text)
    expect(result.address).toBe(address)
    expect(result.amount).toBe('50000')
    expect(result.quoteLabel).not.toBe('swapOut.form.invalidAddress')
  })

  it('drops the lightning fallback of a unified URI and keeps the on-chain address', () => {
    const result = scan(`BITCOIN:${address.toUpperCase()}?AMOUNT=0.0005&LIGHTNING=LNBC1INVOICE`)
    expect(result.address).toBe(address)
    expect(result.amount).toBe('50000')
  })
})
