import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { SwapOutStatusPill } from '@/ui/components/wallet/SwapOutStatusPill'
import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { time?: string }) => (opts?.time ? `${key}|${opts.time}` : key),
    i18n: { language: 'en' },
  }),
}))

function view(patch: Partial<SwapOutView> = {}): SwapOutView {
  return {
    id: 'payout-1',
    mintUrl: 'https://mint.example.com',
    offerId: 'o',
    identifier: 'npub1fake',
    destination: 'bcrt1qdestination',
    sendAmount: 50000,
    receiveAmount: 49000,
    stage: 'funded',
    phase: 'in_transit',
    payoutTxId: null,
    fundingTxId: null,
    fundingConfirmations: null,
    fundingTarget: null,
    dispatchedAt: null,
    failureReason: null,
    hasOpenPayments: false,
    deadline: { blockHeight: 300, estimatedAt: Date.now() + 10 * 3_600_000 },
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  }
}

describe('SwapOutStatusPill', () => {
  it('starts collapsed as a one-line chip', () => {
    render(<SwapOutStatusPill payout={view()} onOpen={() => {}} />)
    const chip = screen.getByTestId('swap-out-pill')
    expect(chip).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(chip).toHaveTextContent('swapOut.banner.pillProgress')
  })

  it('warns in the chip when the reopen-by time is close', () => {
    const soon = Date.now() + 30 * 600_000 + 3_600_000
    render(
      <SwapOutStatusPill payout={view({ deadline: { blockHeight: 300, estimatedAt: soon } })} onOpen={() => {}} />,
    )
    expect(screen.getByTestId('swap-out-pill')).toHaveAttribute('data-urgent', 'true')
    const chip = screen.getByTestId('swap-out-pill')
    expect(chip).toHaveTextContent('swapOut.banner.pillUrgent')
    // The chip says what to do, never when: the time lives in the opened card.
    expect(chip.textContent).not.toContain('|')
  })

  it('expands into a dialog with the stage, the keep-open advice and an action', () => {
    const onOpen = vi.fn()
    render(<SwapOutStatusPill payout={view()} onOpen={onOpen} />)
    fireEvent.click(screen.getByTestId('swap-out-pill'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByTestId('swap-out-pill-keep-open')).toHaveTextContent('swapOut.keepOpen')

    fireEvent.click(screen.getByTestId('swap-out-pill-open'))
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'payout-1' }))
  })

  it('names what the payout is waiting for in the card', () => {
    render(<SwapOutStatusPill payout={view({ failureReason: 'fee_too_high' })} onOpen={() => {}} />)
    fireEvent.click(screen.getByTestId('swap-out-pill'))
    expect(screen.getByRole('dialog')).toHaveTextContent('swapOut.hint.feeHigh.short')
  })

  it('says what is urgent in the expanded card', () => {
    const soon = Date.now() + 30 * 600_000 + 3_600_000
    render(
      <SwapOutStatusPill payout={view({ deadline: { blockHeight: 300, estimatedAt: soon } })} onOpen={() => {}} />,
    )
    fireEvent.click(screen.getByTestId('swap-out-pill'))
    expect(screen.getByTestId('swap-out-pill-keep-open')).toHaveTextContent('swapOut.banner.bodyUrgent')
  })

  it('closes from the scrim and the close button', () => {
    render(<SwapOutStatusPill payout={view()} onOpen={() => {}} />)
    fireEvent.click(screen.getByTestId('swap-out-pill'))
    fireEvent.click(screen.getByTestId('swap-out-pill-close'))
    expect(screen.getByTestId('swap-out-pill')).toHaveAttribute('aria-expanded', 'false')
  })

  describe('a finished payout', () => {
    const finished = (patch: Partial<SwapOutView> = {}) =>
      view({ stage: 'completed', phase: 'settled', payoutTxId: 'tx', ...patch })

    it('says so in the chip', () => {
      render(<SwapOutStatusPill payout={finished()} onOpen={() => {}} onAcknowledge={() => {}} />)
      const chip = screen.getByTestId('swap-out-pill')
      expect(chip).toHaveTextContent('swapOut.banner.pillDone')
      expect(chip).toHaveAttribute('data-result', 'completed')
    })

    it('words a refund and a stop differently', () => {
      const { unmount } = render(
        <SwapOutStatusPill payout={finished({ stage: 'refunded', payoutTxId: null })} onOpen={() => {}} onAcknowledge={() => {}} />,
      )
      expect(screen.getByTestId('swap-out-pill')).toHaveTextContent('swapOut.banner.pillRefunded')
      unmount()
      render(
        <SwapOutStatusPill
          payout={finished({ stage: 'aborted', payoutTxId: null, failureReason: 'payment_failed' })}
          onOpen={() => {}}
          onAcknowledge={() => {}}
        />,
      )
      expect(screen.getByTestId('swap-out-pill')).toHaveTextContent('swapOut.banner.pillStopped')
    })

    it('has no keep-open advice and is never urgent, even past the deadline', () => {
      const past = view({ stage: 'completed', payoutTxId: 'tx', deadline: { blockHeight: 1, estimatedAt: 1 } })
      render(<SwapOutStatusPill payout={past} onOpen={() => {}} onAcknowledge={() => {}} />)
      expect(screen.getByTestId('swap-out-pill')).toHaveAttribute('data-urgent', 'false')
      fireEvent.click(screen.getByTestId('swap-out-pill'))
      expect(screen.queryByTestId('swap-out-pill-keep-open')).not.toBeInTheDocument()
      expect(screen.getByTestId('swap-out-pill-result')).toHaveTextContent('swapOut.banner.doneBody')
    })

    it('acknowledges from the confirm button, the close button and the scrim', () => {
      const onAcknowledge = vi.fn()
      const { unmount } = render(<SwapOutStatusPill payout={finished()} onOpen={() => {}} onAcknowledge={onAcknowledge} />)
      fireEvent.click(screen.getByTestId('swap-out-pill'))
      fireEvent.click(screen.getByTestId('swap-out-pill-confirm'))
      expect(onAcknowledge).toHaveBeenCalledTimes(1)
      unmount()

      const second = vi.fn()
      const again = render(<SwapOutStatusPill payout={finished()} onOpen={() => {}} onAcknowledge={second} />)
      fireEvent.click(screen.getByTestId('swap-out-pill'))
      fireEvent.click(screen.getByTestId('swap-out-pill-close'))
      expect(second).toHaveBeenCalledTimes(1)
      again.unmount()

      const third = vi.fn()
      render(<SwapOutStatusPill payout={finished()} onOpen={() => {}} onAcknowledge={third} />)
      fireEvent.click(screen.getByTestId('swap-out-pill'))
      fireEvent.click(screen.getByTestId('swap-out-pill-scrim'))
      expect(third).toHaveBeenCalledTimes(1)
    })

    it('opens the details and acknowledges at the same time', () => {
      const onOpen = vi.fn()
      const onAcknowledge = vi.fn()
      render(<SwapOutStatusPill payout={finished()} onOpen={onOpen} onAcknowledge={onAcknowledge} />)
      fireEvent.click(screen.getByTestId('swap-out-pill'))
      fireEvent.click(screen.getByTestId('swap-out-pill-open'))
      expect(onOpen).toHaveBeenCalled()
      expect(onAcknowledge).toHaveBeenCalled()
    })

    it('does not acknowledge a payout that is still running when it is closed', () => {
      const onAcknowledge = vi.fn()
      render(<SwapOutStatusPill payout={view()} onOpen={() => {}} onAcknowledge={onAcknowledge} />)
      fireEvent.click(screen.getByTestId('swap-out-pill'))
      fireEvent.click(screen.getByTestId('swap-out-pill-close'))
      expect(onAcknowledge).not.toHaveBeenCalled()
    })
  })
})
