import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }))

import { UsageStatsSheet } from '@/ui/components/common/UsageStatsSheet'

afterEach(cleanup)

describe('UsageStatsSheet choose mode', () => {
  const setup = () => {
    const onChoose = vi.fn()
    render(<UsageStatsSheet isOpen mode="choose" onChoose={onChoose} />)
    return { onChoose }
  }

  it('main view shows only the short copy, no lists, equal buttons and the footnote', () => {
    setup()
    expect(screen.getByText('usageStats.body')).toBeTruthy()
    expect(screen.getByText('usageStats.footnote')).toBeTruthy()
    expect(screen.queryByText('usageStats.sentTitle')).toBeNull()
    expect(screen.queryByText('usageStats.notSent.keys')).toBeNull()
    expect(screen.queryByLabelText('common.back')).toBeNull()
    const accept = screen.getByText('usageStats.accept')
    const decline = screen.getByText('usageStats.decline')
    expect(accept.className).toBe(decline.className)
  })

  it('focuses the title, not a choice button', async () => {
    setup()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText('usageStats.title')))
    expect(document.activeElement?.tagName).toBe('H2')
  })

  it('detail view shows both lists, a back arrow and keeps the buttons; back returns', () => {
    setup()
    fireEvent.click(screen.getByText('usageStats.link'))
    expect(screen.getByText('usageStats.sent.errorCode')).toBeTruthy()
    expect(screen.getByText('usageStats.notSent.unlock')).toBeTruthy()
    expect(screen.getByText('usageStats.accept')).toBeTruthy()
    expect(screen.getByText('usageStats.decline')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('common.back'))
    expect(screen.getByText('usageStats.body')).toBeTruthy()
    expect(screen.queryByText('usageStats.sentTitle')).toBeNull()
  })

  it('every row has a decorative icon, with different icons for sent vs never sent', () => {
    setup()
    fireEvent.click(screen.getByText('usageStats.link'))
    const sent = screen.getAllByTestId('usage-stats-icon-sent')
    const never = screen.getAllByTestId('usage-stats-icon-never')
    expect(sent).toHaveLength(5)
    expect(never).toHaveLength(8)
    for (const icon of [...sent, ...never]) expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(sent[0].getAttribute('class')).toContain('lucide-circle-check')
    expect(never[0].getAttribute('class')).toContain('lucide-lock')
    expect(screen.getAllByRole('listitem')).toHaveLength(13)
  })

  it('Escape and backdrop clicks neither close nor choose', () => {
    const { onChoose } = setup()
    fireEvent.keyDown(document, { key: 'Escape' })
    const backdrop = document.querySelector('[data-sheet-no-drag]') as HTMLElement
    fireEvent.click(backdrop)
    expect(screen.getByTestId('usage-stats-sheet')).toBeTruthy()
    expect(onChoose).not.toHaveBeenCalled()
  })

  it('has no drag handle or close control, and the buttons report the choice', () => {
    const { onChoose } = setup()
    expect(document.querySelector('[data-sheet-drag-handle]')).toBeNull()
    expect(screen.queryByText('common.close')).toBeNull()
    fireEvent.click(screen.getByText('usageStats.accept'))
    fireEvent.click(screen.getByText('usageStats.decline'))
    expect(onChoose.mock.calls).toEqual([[true], [false]])
  })
})

describe('UsageStatsSheet info mode', () => {
  it('shows the detail only with a single Close, and Escape closes it', () => {
    const onClose = vi.fn()
    render(<UsageStatsSheet isOpen mode="info" onClose={onClose} />)
    expect(screen.getByText('usageStats.notSent.keys')).toBeTruthy()
    expect(screen.queryByText('usageStats.accept')).toBeNull()
    expect(screen.queryByLabelText('common.back')).toBeNull()
    fireEvent.click(screen.getByText('common.close'))
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
