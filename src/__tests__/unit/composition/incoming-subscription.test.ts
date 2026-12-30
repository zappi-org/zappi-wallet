import { describe, it, expect, vi } from 'vitest'
import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import {
  createIncomingRouter,
  createIncomingSubscription,
  createSeenFallback,
} from '@/composition/incoming-subscription'
import { incrementNetCounter } from '@/adapters/telemetry/net-counters'

vi.mock('@/adapters/telemetry/net-counters', () => ({ incrementNetCounter: vi.fn() }))

const msg = (content: string): UnwrappedMessage => ({ eventId: 'e1', content, sender: 's', kind: 14, createdAt: 0 })

describe('createIncomingRouter', () => {
  it('sends a matching message to its handler only', async () => {
    const handled = vi.fn().mockResolvedValue(undefined)
    const fallback = vi.fn().mockResolvedValue(undefined)
    const route = createIncomingRouter(
      [{ matches: (m) => m.content === 'card', handle: handled }],
      fallback,
    )
    await route(msg('card'), { source: 'recovery' })
    expect(handled).toHaveBeenCalledTimes(1)
    expect(handled).toHaveBeenCalledWith(expect.anything(), { source: 'recovery' })
    expect(fallback).not.toHaveBeenCalled()
  })

  it('sends everything unmatched to the fallback (the ecash receiver)', async () => {
    const fallback = vi.fn().mockResolvedValue(undefined)
    const route = createIncomingRouter([{ matches: () => false, handle: vi.fn() }], fallback)
    await route(msg('cashuA...'), { source: 'live' })
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  it('first matching handler wins', async () => {
    const a = vi.fn().mockResolvedValue(undefined)
    const b = vi.fn().mockResolvedValue(undefined)
    const route = createIncomingRouter(
      [{ matches: () => true, handle: a }, { matches: () => true, handle: b }],
      vi.fn(),
    )
    await route(msg('x'), { source: 'live' })
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).not.toHaveBeenCalled()
  })
})

describe('createIncomingSubscription', () => {
  function setup(
    route: (m: UnwrappedMessage, ctx: { source: 'live' | 'recovery' }) => Promise<void> = vi.fn().mockResolvedValue(undefined),
    extras?: () => { pubkey: string; secret: string }[],
  ) {
    const unsub = vi.fn()
    const gateway = { subscribeGiftWraps: vi.fn().mockReturnValue(unsub) }
    const sub = createIncomingSubscription({ gateway, route, getPersistentRelays: () => ['wss://r'], getExtraRecipients: extras })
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

  describe('with extra keys to listen on', () => {
    const extras = () => [{ pubkey: 'inbox-pk', secret: 'inbox-sk' }]

    it('opens one subscription for the wallet key and one for each extra key, each with its own cursor', () => {
      const { sub, gateway } = setup(undefined, extras)

      sub.start('pk')

      const params = gateway.subscribeGiftWraps.mock.calls.map(([p]) => p)
      expect(params).toHaveLength(2)
      expect(params[0]).toMatchObject({ recipientPubkey: 'pk' })
      expect(params[0]).not.toHaveProperty('recipientSecret')
      expect(params[1]).toMatchObject({ recipientPubkey: 'inbox-pk', recipientSecret: 'inbox-sk' })
      expect(params[0].cursor.key).not.toBe(params[1].cursor.key)
    })

    it('routes what arrives on either key through the same router, as live', async () => {
      const route = vi.fn().mockResolvedValue(undefined)
      const { sub, gateway } = setup(route, extras)
      sub.start('pk')

      for (const [, handler] of gateway.subscribeGiftWraps.mock.calls) await handler(msg('x'))

      expect(route).toHaveBeenCalledTimes(2)
      expect(route).toHaveBeenCalledWith(expect.anything(), { source: 'live' })
    })

    it('stop releases every subscription, and a restart opens them all again', () => {
      const { sub, gateway, unsub } = setup(undefined, extras)
      sub.start('pk')

      sub.stop()
      sub.stop()
      expect(unsub).toHaveBeenCalledTimes(2)
      sub.start('pk')

      expect(gateway.subscribeGiftWraps).toHaveBeenCalledTimes(4)
    })

    it('asks for the extra keys at each start, so a key that changed is the one listened on', () => {
      let key = 'first'
      const { sub, gateway } = setup(undefined, () => [{ pubkey: key, secret: 's' }])
      sub.start('pk')
      sub.stop()
      key = 'second'
      sub.start('pk')

      expect(gateway.subscribeGiftWraps.mock.calls.map(([p]) => p.recipientPubkey)).toEqual(['pk', 'first', 'pk', 'second'])
    })

    it('does not open the extra subscriptions twice for a second start', () => {
      const { sub, gateway } = setup(undefined, extras)

      sub.start('pk')
      sub.start('pk')

      expect(gateway.subscribeGiftWraps).toHaveBeenCalledTimes(2)
    })

    it('opens only the wallet key when there is no extra key', () => {
      const { sub, gateway } = setup(undefined, () => [])

      sub.start('pk')

      expect(gateway.subscribeGiftWraps).toHaveBeenCalledTimes(1)
    })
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

describe('createSeenFallback', () => {
  const store = (existing: { result: string } | null) => ({
    findById: vi.fn().mockResolvedValue(existing),
    save: vi.fn().mockResolvedValue(undefined),
  })

  it('records an unrecognised message as seen', async () => {
    const s = store(null)
    await createSeenFallback(s as never)(msg('x'))
    expect(s.save).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'e1', result: 'seen' }))
  })

  it('re-records a message that is already seen', async () => {
    const s = store({ result: 'seen' })
    await createSeenFallback(s as never)(msg('x'))
    expect(s.save).toHaveBeenCalledTimes(1)
  })

  it.each(['success', 'skipped', 'pending', 'failed'])('never overwrites an existing %s result', async (result) => {
    const s = store({ result })
    await createSeenFallback(s as never)(msg('x'))
    expect(s.save).not.toHaveBeenCalled()
  })
})

describe('router with an ecash handler and the seen fallback', () => {
  it('counts every live message as received, whichever handler takes it', async () => {
    vi.mocked(incrementNetCounter).mockClear()
    const route = createIncomingRouter(
      [{ matches: (m) => m.content === 'cashuA', handle: vi.fn().mockResolvedValue(undefined) }],
      vi.fn().mockResolvedValue(undefined),
    )
    const gateway = { subscribeGiftWraps: vi.fn().mockReturnValue(vi.fn()) }
    createIncomingSubscription({ gateway, route, getPersistentRelays: () => [] }).start('pk')
    const onMessage = gateway.subscribeGiftWraps.mock.calls[0][1]

    await onMessage(msg('cashuA'))
    await onMessage(msg('anchor'))

    expect(incrementNetCounter).toHaveBeenCalledTimes(2)
    expect(incrementNetCounter).toHaveBeenCalledWith('giftwrap_events_received')
  })
})
