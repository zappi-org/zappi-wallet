import { describe, it, expect, vi } from 'vitest'
import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import {
  createIncomingRouter,
  createIncomingSubscription,
} from '@/composition/incoming-subscription'

const msg = (content: string): UnwrappedMessage => ({ eventId: 'e1', content, sender: 's' })

describe('createIncomingRouter', () => {
  it('sends a matching message to its handler only', async () => {
    const handled = vi.fn().mockResolvedValue(undefined)
    const fallback = vi.fn().mockResolvedValue(undefined)
    const route = createIncomingRouter(
      [{ matches: (m) => m.content === 'card', handle: handled }],
      fallback,
    )
    await route(msg('card'))
    expect(handled).toHaveBeenCalledTimes(1)
    expect(fallback).not.toHaveBeenCalled()
  })

  it('sends everything unmatched to the fallback (the ecash receiver)', async () => {
    const fallback = vi.fn().mockResolvedValue(undefined)
    const route = createIncomingRouter([{ matches: () => false, handle: vi.fn() }], fallback)
    await route(msg('cashuA...'))
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  it('first matching handler wins', async () => {
    const a = vi.fn().mockResolvedValue(undefined)
    const b = vi.fn().mockResolvedValue(undefined)
    const route = createIncomingRouter(
      [{ matches: () => true, handle: a }, { matches: () => true, handle: b }],
      vi.fn(),
    )
    await route(msg('x'))
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).not.toHaveBeenCalled()
  })
})

describe('createIncomingSubscription', () => {
  function setup(route: (m: UnwrappedMessage) => Promise<void> = vi.fn().mockResolvedValue(undefined)) {
    const unsub = vi.fn()
    const gateway = { subscribeGiftWraps: vi.fn().mockReturnValue(unsub) }
    const sub = createIncomingSubscription({ gateway, route, getPersistentRelays: () => ['wss://r'] })
    return { sub, gateway, unsub, route }
  }

  it('opens one subscription however often start is called', () => {
    const { sub, gateway } = setup()
    sub.start('pk')
    sub.start('pk')
    expect(gateway.subscribeGiftWraps).toHaveBeenCalledTimes(1)
  })

  it('stop releases it and allows a restart', () => {
    const { sub, gateway, unsub } = setup()
    sub.start('pk')
    sub.stop()
    sub.stop()
    expect(unsub).toHaveBeenCalledTimes(1)
    sub.start('pk')
    expect(gateway.subscribeGiftWraps).toHaveBeenCalledTimes(2)
  })

  it('a failing route does not escape the relay callback', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { sub, gateway } = setup(vi.fn().mockRejectedValue(new Error('boom')))
    sub.start('pk')
    const handler = gateway.subscribeGiftWraps.mock.calls[0][1]
    await expect(handler(msg('x'))).resolves.toBeUndefined()
    warn.mockRestore()
  })

  it('contains a handler that throws synchronously (no unhandled rejection)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const route = createIncomingRouter(
      [{ matches: () => { throw new Error('bad json') }, handle: vi.fn() }],
      vi.fn().mockResolvedValue(undefined),
    )
    const { sub, gateway } = setup(route)
    sub.start('pk')
    const onMessage = gateway.subscribeGiftWraps.mock.calls[0][1]
    await expect(onMessage(msg('plain'))).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
