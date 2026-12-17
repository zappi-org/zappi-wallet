import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PUSH_OPEN_MAX_AGE_MS,
  clearPushOpenIntent,
  consumePushOpenIntent,
  listenForPushOpen,
  peekPushOpenIntent,
  recordPushOpenIntent,
  takePushOpenParam,
  useRunPushOpenIntent,
} from '@/ui/utils/push-open-intent'

afterEach(() => clearPushOpenIntent())

describe('push open intent', () => {
  it('is consumed once', () => {
    recordPushOpenIntent('swap-progress', 1000)
    expect(consumePushOpenIntent(1001)).toBe('swap-progress')
    expect(consumePushOpenIntent(1002)).toBeNull()
  })

  it('expires', () => {
    recordPushOpenIntent('swap-progress', 1000)
    expect(peekPushOpenIntent(1000 + PUSH_OPEN_MAX_AGE_MS + 1)).toBeNull()
    expect(consumePushOpenIntent(1000 + PUSH_OPEN_MAX_AGE_MS + 2)).toBeNull()
  })

  it('records from the service worker message and ignores other messages', () => {
    const target = new EventTarget()
    const stop = listenForPushOpen(target)
    const send = (data: unknown) => target.dispatchEvent(new MessageEvent('message', { data }))
    send({ type: 'zappi-push', title: 'x' })
    send({ type: 'zappi-push-open', target: 'elsewhere' })
    expect(peekPushOpenIntent()).toBeNull()
    send({ type: 'zappi-push-open', target: 'swap-progress' })
    expect(peekPushOpenIntent()).toBe('swap-progress')
    stop()
  })

  it('records the ?open= param and clears it from the URL', () => {
    const replaceState = vi.fn()
    takePushOpenParam(
      { href: 'https://app.example/?open=swap-progress&x=1#h' },
      { replaceState, state: null },
    )
    expect(peekPushOpenIntent()).toBe('swap-progress')
    expect(replaceState).toHaveBeenCalledWith(null, '', '/?x=1#h')
  })

  it('clears an unknown ?open= param without recording', () => {
    const replaceState = vi.fn()
    takePushOpenParam({ href: 'https://app.example/?open=nope' }, { replaceState, state: null })
    expect(replaceState).toHaveBeenCalledWith(null, '', '/')
    expect(peekPushOpenIntent()).toBeNull()
  })

  it('leaves a URL without the param alone', () => {
    const replaceState = vi.fn()
    takePushOpenParam({ href: 'https://app.example/' }, { replaceState, state: null })
    expect(replaceState).not.toHaveBeenCalled()
  })
})

describe('useRunPushOpenIntent', () => {
  it('waits while not ready (locked / no payout), then fires once', () => {
    const run = vi.fn()
    recordPushOpenIntent('swap-progress')
    const { rerender } = renderHook(({ enabled }) => useRunPushOpenIntent('swap-progress', enabled, run), {
      initialProps: { enabled: false },
    })
    expect(run).not.toHaveBeenCalled()
    rerender({ enabled: true })
    expect(run).toHaveBeenCalledTimes(1)
    rerender({ enabled: false })
    rerender({ enabled: true })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('fires immediately when already ready, and again for a later tap', () => {
    const run = vi.fn()
    renderHook(() => useRunPushOpenIntent('swap-progress', true, run))
    expect(run).not.toHaveBeenCalled()
    act(() => recordPushOpenIntent('swap-progress'))
    expect(run).toHaveBeenCalledTimes(1)
    act(() => recordPushOpenIntent('swap-progress'))
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('does nothing without an intent', () => {
    const run = vi.fn()
    renderHook(() => useRunPushOpenIntent('swap-progress', true, run))
    expect(run).not.toHaveBeenCalled()
  })
})
