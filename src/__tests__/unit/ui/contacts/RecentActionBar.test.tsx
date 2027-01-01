import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

import { RecentActionBar } from '@/ui/screens/Contacts/RecentActionBar'
import { useRecentAction } from '@/ui/hooks/use-recent-action'

let reduceMotion = false
vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
  useReducedMotion: () => reduceMotion,
  motion: {
    p: ({ initial, animate, exit, children, ...rest }: Record<string, unknown> & { children: ReactNode }) => (
      <p data-initial={JSON.stringify(initial)} data-animate={JSON.stringify(animate)} data-exit={JSON.stringify(exit)} {...(rest as object)}>{children}</p>
    ),
  },
}))

afterEach(() => { vi.useRealTimers(); reduceMotion = false })

describe('RecentActionBar', () => {
  it('keeps a live region and shows the message in it', () => {
    const { rerender } = render(<RecentActionBar action={null} />)
    const region = screen.getByRole('status')
    expect(region.textContent).toBe('')
    rerender(<RecentActionBar action={{ id: 1, message: 'Bob에게 친구 요청을 보냈어요' }} />)
    expect(screen.getByRole('status')).toBe(region)
    expect(region.textContent).toBe('Bob에게 친구 요청을 보냈어요')
  })

  it('rises in 200ms and sinks out in 150ms', () => {
    render(<RecentActionBar action={{ id: 1, message: 'x' }} />)
    const bar = screen.getByText('x')
    expect(JSON.parse(bar.dataset.initial!)).toEqual({ opacity: 0, y: 24 })
    expect(JSON.parse(bar.dataset.animate!)).toEqual({ opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.2, 0, 0, 1] } })
    expect(JSON.parse(bar.dataset.exit!)).toEqual({ opacity: 0, y: 24, transition: { duration: 0.15, ease: [0.4, 0, 1, 1] } })
  })

  it('only fades under reduced motion', () => {
    reduceMotion = true
    render(<RecentActionBar action={{ id: 1, message: 'x' }} />)
    const bar = screen.getByText('x')
    expect(JSON.parse(bar.dataset.initial!)).toEqual({ opacity: 0, y: 0 })
    expect(JSON.parse(bar.dataset.exit!).y).toBe(0)
  })

  it('offers the undo as a button, and running it also lets the owner clear the bar', () => {
    const run = vi.fn()
    const onDone = vi.fn()
    render(<RecentActionBar action={{ id: 1, message: '요청을 지웠어요', undo: { label: '되돌리기', run } }} onDone={onDone} />)
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }))
    expect(run).toHaveBeenCalledTimes(1)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('has no button when there is nothing to take back', () => {
    render(<RecentActionBar action={{ id: 1, message: 'x' }} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('sits above the tab dock', () => {
    render(<RecentActionBar action={null} />)
    expect(screen.getByRole('status').style.bottom).toContain('--app-bottom-nav-clearance')
  })
})

describe('useRecentAction', () => {
  it('clears itself after 3s and a newer action restarts the wait', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useRecentAction())
    expect(result.current[0]).toBeNull()
    act(() => result.current[1]('first'))
    expect(result.current[0]).toMatchObject({ message: 'first' })
    act(() => { vi.advanceTimersByTime(2000) })
    act(() => result.current[1]('second'))
    const id = result.current[0]!.id
    act(() => { vi.advanceTimersByTime(2000) })
    expect(result.current[0]).toMatchObject({ id, message: 'second' })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(result.current[0]).toBeNull()
  })

  it('waits 5s when there is something to take back', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useRecentAction())
    act(() => result.current[1]('deleted', { label: 'undo', run: vi.fn() }))
    act(() => { vi.advanceTimersByTime(4000) })
    expect(result.current[0]).toMatchObject({ message: 'deleted' })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(result.current[0]).toBeNull()
  })

  it('clear removes it at once', () => {
    const { result } = renderHook(() => useRecentAction())
    act(() => result.current[1]('x'))
    act(() => result.current[2]())
    expect(result.current[0]).toBeNull()
  })
})
