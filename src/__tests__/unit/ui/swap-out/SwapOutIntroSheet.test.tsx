import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { SwapOutIntroSheet } from '@/ui/screens/SwapOut/SwapOutIntroSheet'
import {
  isSwapOutIntroSeen,
  setSwapOutIntroSeen,
} from '@/ui/utils/swap-out-intro'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/ui/components/common/BottomSheet', () => ({
  BottomSheet: ({
    isOpen,
    onClose,
    children,
  }: {
    isOpen: boolean
    onClose: () => void
    children: ReactNode
  }) =>
    isOpen ? (
      <div data-testid="sheet">
        <button onClick={onClose}>dismiss</button>
        {children}
      </div>
    ) : null,
}))

function renderSheet(props: { onClose?: () => void; onDone?: (v: boolean) => void; isOpen?: boolean } = {}) {
  return render(
    <SwapOutIntroSheet
      isOpen={props.isOpen ?? true}
      dontShowAgain={false}
      onClose={props.onClose ?? (() => {})}
      onDone={props.onDone ?? (() => {})}
    />,
  )
}

describe('swap-out intro storage', () => {
  beforeEach(() => localStorage.clear())

  it('is unseen by default and remembers the choice either way', () => {
    expect(isSwapOutIntroSeen()).toBe(false)
    setSwapOutIntroSeen(true)
    expect(isSwapOutIntroSeen()).toBe(true)
    setSwapOutIntroSeen(false)
    expect(isSwapOutIntroSeen()).toBe(false)
  })
})

describe('SwapOutIntroSheet', () => {
  it('renders nothing while closed', () => {
    renderSheet({ isOpen: false })
    expect(screen.queryByTestId('swap-out-intro')).not.toBeInTheDocument()
  })

  it('walks three pages and only offers "don\'t show again" on the last', () => {
    renderSheet()
    expect(screen.getByTestId('swap-out-intro')).toHaveAttribute('data-page', '1')
    expect(screen.queryByTestId('swap-out-intro-dont-show')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('swapOut.intro.next'))
    expect(screen.getByTestId('swap-out-intro')).toHaveAttribute('data-page', '2')

    fireEvent.click(screen.getByText('swapOut.intro.next'))
    expect(screen.getByTestId('swap-out-intro')).toHaveAttribute('data-page', '3')
    expect(screen.getByTestId('swap-out-intro-dont-show')).toBeInTheDocument()
    expect(screen.queryByText('swapOut.intro.next')).not.toBeInTheDocument()
  })

  it('describes the swap by name on the first page and lists all three steps', () => {
    renderSheet()
    expect(screen.getByRole('heading', { name: 'swapOut.intro.flowTitle' })).toBeInTheDocument()
    for (const step of ['preparing', 'inProgress', 'completed']) {
      expect(screen.getAllByText(`swapOut.step.${step}`).length).toBeGreaterThan(0)
    }
  })

  it('joins the three steps with a connector line between each pair, like the progress stepper', () => {
    renderSheet()
    expect(screen.getAllByTestId('swap-out-intro-line')).toHaveLength(2)
  })

  it('titles the second page with the second step and says the user can resume from it', () => {
    renderSheet()
    fireEvent.click(screen.getByText('swapOut.intro.next'))
    expect(screen.getByRole('heading', { name: 'swapOut.step.inProgress' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'swapOut.intro.flowTitle' })).not.toBeInTheDocument()
    expect(screen.getByTestId('swap-out-intro-body')).toHaveTextContent('swapOut.intro.appBody')
    expect(screen.getByTestId('swap-out-intro-body')).toHaveTextContent('swapOut.intro.appResume')
  })

  it('sizes the sheet for its tallest page so it never changes height', () => {
    renderSheet()
    const sizer = screen.getByTestId('swap-out-intro-sizer')
    expect(sizer).toHaveAttribute('aria-hidden', 'true')
    expect(sizer.querySelector('input')).toBeDisabled()
    expect(sizer.querySelector('[data-testid]')).toBeNull()
  })

  it('reports the checkbox state when finished', () => {
    const onDone = vi.fn()
    renderSheet({ onDone })
    fireEvent.click(screen.getByText('swapOut.intro.next'))
    fireEvent.click(screen.getByText('swapOut.intro.next'))
    fireEvent.click(screen.getByTestId('swap-out-intro-dont-show'))
    fireEvent.click(screen.getByText('swapOut.intro.done'))
    expect(onDone).toHaveBeenCalledWith(true)
  })

  it('starts the checkbox from the saved choice so reopening can undo it', () => {
    const onDone = vi.fn()
    render(<SwapOutIntroSheet isOpen dontShowAgain onClose={() => {}} onDone={onDone} />)
    fireEvent.click(screen.getByText('swapOut.intro.next'))
    fireEvent.click(screen.getByText('swapOut.intro.next'))
    expect(screen.getByTestId('swap-out-intro-dont-show')).toBeChecked()
    fireEvent.click(screen.getByTestId('swap-out-intro-dont-show'))
    fireEvent.click(screen.getByText('swapOut.intro.done'))
    expect(onDone).toHaveBeenCalledWith(false)
  })

  it('dismissing without finishing does not report a choice', () => {
    const onDone = vi.fn()
    const onClose = vi.fn()
    renderSheet({ onDone, onClose })
    fireEvent.click(screen.getByText('dismiss'))
    expect(onClose).toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('starts from the first page each time it opens', () => {
    const { rerender } = renderSheet()
    fireEvent.click(screen.getByText('swapOut.intro.next'))
    rerender(<SwapOutIntroSheet isOpen={false} dontShowAgain={false} onClose={() => {}} onDone={() => {}} />)
    rerender(<SwapOutIntroSheet isOpen dontShowAgain={false} onClose={() => {}} onDone={() => {}} />)
    expect(screen.getByTestId('swap-out-intro')).toHaveAttribute('data-page', '1')
  })
})
