import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { useAppStore } from '@/store'
import { SwapOutProgressModal } from '@/ui/screens/SwapOut/SwapOutProgress'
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
    offerId: 'fake:offer-1',
    identifier: 'npub1fake',
    destination: 'bcrt1qdestination',
    sendAmount: 100000,
    receiveAmount: 99000,
    stage: 'funded',
    phase: 'in_transit',
    payoutTxId: null,
    fundingTxId: null,
    fundingConfirmations: null,
    fundingTarget: null,
    dispatchedAt: null,
    failureReason: null,
    hasOpenPayments: false,
    deadline: { blockHeight: 209, estimatedAt: Date.now() + 3600_000 },
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  }
}

describe('SwapOutProgressModal', () => {
  beforeEach(() => {
    useAppStore.getState().resetSwapOuts()
  })

  it('follows the live payout in the store while open', () => {
    useAppStore.getState().setSwapOuts([view()])
    render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
    expect(screen.getByTestId('swap-out-step-preparing')).toHaveAttribute('data-state', 'active')

    act(() => {
      useAppStore.getState().upsertSwapOut(
        view({ stage: 'sweeping', phase: 'awaiting_confirmation', payoutTxId: 'tx-live' }),
      )
    })
    expect(screen.getByTestId('swap-out-step-inProgress')).toHaveAttribute('data-state', 'active')
    expect(screen.getAllByText('tx-live').length).toBeGreaterThan(0)
  })

  it('shows the provider funding txid and confirmations under the funding step', () => {
    const funding = '5c1d0e7a9b3f24681a0c5e7d9f1b3a5c7e9d1f3b5a7c9e1d3f5b7a9c1e3d5f70'
    useAppStore.getState().setSwapOuts([view({ fundingTxId: funding, fundingConfirmations: 0 })])
    render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
    expect(screen.getByTestId('swap-out-step-tx')).toHaveTextContent('5c1d0e…3d5f70')
    expect(screen.getByTestId('swap-out-step-hint')).toHaveTextContent('swapOut.hint.lockup.long')
  })

  it('shows no funding line before the provider funded it', () => {
    useAppStore.getState().setSwapOuts([view({ stage: 'paying', dispatchedAt: 5 })])
    render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
    expect(screen.queryByTestId('swap-out-step-tx')).not.toBeInTheDocument()
    expect(screen.getByTestId('swap-out-step-hint')).toHaveTextContent('swapOut.hint.payingSent.long')
  })

  it('renders nothing when no payout is selected', () => {
    useAppStore.getState().setSwapOuts([view()])
    render(<SwapOutProgressModal payoutId={null} onClose={() => {}} />)
    expect(screen.queryByTestId('swap-out-step-preparing')).not.toBeInTheDocument()
  })

  it('translates known failure codes and falls back for unknown ones', () => {
    useAppStore.getState().setSwapOuts([view({ stage: 'aborted', failureReason: 'payment_failed' })])
    const { unmount } = render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
    expect(screen.getByTestId('swap-out-failure')).toHaveTextContent('swapOut.failure.paymentFailed')
    expect(screen.queryByText('payment_failed')).not.toBeInTheDocument()
    unmount()

    useAppStore.getState().setSwapOuts([view({ stage: 'aborted', failureReason: 'something_new' })])
    render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
    expect(screen.getByTestId('swap-out-failure')).toHaveTextContent('swapOut.failure.unknown')
  })

  it('shows a failure reason only when it applies to the current stage', () => {
    useAppStore.getState().setSwapOuts([
      view({ stage: 'completed', phase: 'settled', failureReason: 'fee_too_high', payoutTxId: 'tx-done' }),
    ])
    const completed = render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
    expect(screen.queryByTestId('swap-out-failure')).not.toBeInTheDocument()
    completed.unmount()

    useAppStore.getState().setSwapOuts([
      view({ stage: 'sweeping', phase: 'awaiting_confirmation', failureReason: 'fee_too_high' }),
    ])
    const sweeping = render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
    expect(screen.queryByTestId('swap-out-failure')).not.toBeInTheDocument()
    sweeping.unmount()

    useAppStore.getState().setSwapOuts([
      view({ stage: 'refunded', phase: 'failed', failureReason: 'spent_by_provider' }),
    ])
    const refunded = render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
    expect(screen.getByTestId('swap-out-failure')).toHaveTextContent('swapOut.failure.reclaimed')
    refunded.unmount()

    // A running payout's wait reason is the step hint, never a second line.
    useAppStore.getState().setSwapOuts([view({ stage: 'funded', failureReason: 'fee_too_high' })])
    render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
    expect(screen.queryByTestId('swap-out-failure')).not.toBeInTheDocument()
    expect(screen.getByTestId('swap-out-step-hint')).toHaveTextContent('swapOut.hint.feeHigh.long')
  })

  describe('stepper', () => {
    const states = () =>
      ['preparing', 'inProgress', 'completed'].map((id) =>
        screen.getByTestId(`swap-out-step-${id}`).getAttribute('data-state'),
      )

    it('marks earlier steps done, the current one active, later ones pending', () => {
      useAppStore.getState().setSwapOuts([view({ stage: 'sweeping' })])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(states()).toEqual(['done', 'active', 'pending'])
    })

    it.each(['paying', 'funded'] as const)('keeps %s on the first step', (stage) => {
      useAppStore.getState().setSwapOuts([view({ stage })])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(states()).toEqual(['active', 'pending', 'pending'])
    })

    it('shows the payout txid under the in-progress step once it exists', () => {
      useAppStore.getState().setSwapOuts([view({ stage: 'sweeping', payoutTxId: null })])
      const first = render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(screen.queryByTestId('swap-out-step-payout-tx')).not.toBeInTheDocument()
      first.unmount()

      const txid = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
      useAppStore.getState().setSwapOuts([view({ stage: 'sweeping', payoutTxId: txid })])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(screen.getByTestId('swap-out-step-payout-tx')).toHaveTextContent('a1b2c3…7e8f90')
    })

    it('marks every step done once completed', () => {
      useAppStore.getState().setSwapOuts([view({ stage: 'completed', payoutTxId: 'tx' })])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(states()).toEqual(['done', 'done', 'done'])
    })

    it('tells the user the latest time to reopen the app, ahead of the lockup deadline', () => {
      const estimatedAt = new Date(2030, 0, 15, 16, 0).getTime()
      useAppStore.getState().setSwapOuts([
        view({ stage: 'funded', deadline: { blockHeight: 300, estimatedAt } }),
      ])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      const reopenBy = new Date(estimatedAt - 30 * 600_000)
      const hhmm = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(reopenBy)
      expect(screen.getByTestId('swap-out-keep-open').textContent).toContain(hhmm)
    })

    it('puts the reason a payout is waiting under the active step, not in a separate line', () => {
      useAppStore.getState().setSwapOuts([view({ stage: 'funded', failureReason: 'fee_too_high' })])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(screen.getByTestId('swap-out-step-hint')).toHaveTextContent('swapOut.hint.feeHigh.long')
      expect(screen.queryByTestId('swap-out-failure')).not.toBeInTheDocument()
    })

    it('says what a plain funded payout is waiting for', () => {
      useAppStore.getState().setSwapOuts([view({ stage: 'funded' })])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(screen.getByTestId('swap-out-step-hint')).toHaveTextContent('swapOut.hint.lockup.long')
    })

    it('asks to keep the app open only while the app still has work to do', () => {
      useAppStore.getState().setSwapOuts([view({ stage: 'paying' })])
      const { unmount } = render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(screen.getByTestId('swap-out-keep-open')).toBeInTheDocument()
      unmount()

      useAppStore.getState().setSwapOuts([view({ stage: 'sweeping', payoutTxId: null })])
      const second = render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(screen.getByTestId('swap-out-keep-open')).toBeInTheDocument()
      second.unmount()

      useAppStore.getState().setSwapOuts([view({ stage: 'sweeping', payoutTxId: 'tx-broadcast' })])
      const third = render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(screen.queryByTestId('swap-out-keep-open')).not.toBeInTheDocument()
      third.unmount()

      useAppStore.getState().setSwapOuts([view({ stage: 'completed', payoutTxId: 'tx' })])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(screen.queryByTestId('swap-out-keep-open')).not.toBeInTheDocument()
    })

    it.each([
      ['aborted', 'prepare_failed', null, ['failed', 'pending', 'pending']],
      ['aborted', 'interrupted_before_payment', null, ['failed', 'pending', 'pending']],
      ['aborted', 'payment_failed', null, ['failed', 'pending', 'pending']],
      ['aborted', 'expired', null, ['failed', 'pending', 'pending']],
      ['refunded', 'spent_by_provider', null, ['failed', 'pending', 'pending']],
      ['aborted', 'expired', 'tx-1', ['done', 'failed', 'pending']],
    ] as const)('marks the failed step on %s / %s', (stage, failureReason, payoutTxId, expected) => {
      useAppStore.getState().setSwapOuts([view({ stage, failureReason, payoutTxId })])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(states()).toEqual(expected)
      expect(screen.queryByTestId('swap-out-keep-open')).not.toBeInTheDocument()
      expect(screen.getByTestId('swap-out-failure')).toBeInTheDocument()
    })

    it('says the funds were restored once no payment is left open', () => {
      useAppStore.getState().setSwapOuts([
        view({ stage: 'aborted', failureReason: 'payment_failed', hasOpenPayments: false }),
      ])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(screen.getByTestId('swap-out-refund')).toHaveTextContent('swapOut.refund.done')
    })

    it('says the funds are still being restored while a payment is open', () => {
      useAppStore.getState().setSwapOuts([
        view({ stage: 'refunded', failureReason: 'spent_by_provider', hasOpenPayments: true }),
      ])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(screen.getByTestId('swap-out-refund')).toHaveTextContent('swapOut.refund.pending')
    })

    it('shows no refund line for a payout that is still running', () => {
      useAppStore.getState().setSwapOuts([view({ stage: 'funded', failureReason: 'fee_too_high' })])
      render(<SwapOutProgressModal payoutId="payout-1" onClose={() => {}} />)
      expect(screen.queryByTestId('swap-out-refund')).not.toBeInTheDocument()
      expect(screen.getByTestId('swap-out-step-preparing')).toHaveAttribute('data-state', 'active')
      expect(screen.getByTestId('swap-out-step-hint')).toHaveTextContent('swapOut.hint.feeHigh.long')
    })
  })
})
