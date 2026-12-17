import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TxExplorerLink } from '@/ui/components/common/TxExplorerLink'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const TXID = 'cd'.repeat(32)

describe('TxExplorerLink', () => {
  it('links to mempool.space on mainnet in a new tab', () => {
    render(<TxExplorerLink txid={TXID} network="mainnet" />)
    const link = screen.getByTestId('swap-out-explorer-link')
    expect(link).toHaveAttribute('href', `https://mempool.space/tx/${TXID}`)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link).toHaveAttribute('aria-label', 'swapOut.explorer.open')
  })

  it('renders nothing on regtest, for an unknown network or a bad txid', () => {
    const { container, rerender } = render(<TxExplorerLink txid={TXID} network="regtest" />)
    expect(container).toBeEmptyDOMElement()
    rerender(<TxExplorerLink txid={TXID} network={null} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<TxExplorerLink txid="nothex" network="mainnet" />)
    expect(container).toBeEmptyDOMElement()
  })
})
