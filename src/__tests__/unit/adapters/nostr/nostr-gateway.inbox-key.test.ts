/**
 * NostrGatewayAdapter — gift wraps written to a key other than the wallet's own.
 *
 * Real crypto; only the relay pool is replaced. A friend writes to my receive key, so the gateway
 * must be able to open a wrap with the secret it is given, and must not open it with its own key.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { generateSecretKey, getPublicKey } from 'nostr-tools'
import { bytesToHex } from '@noble/hashes/utils.js'

const mockQuerySync = vi.fn()
const subscribeCalls: { filters: unknown[]; opts: { onevent: (e: unknown) => void } }[] = []
const mockEnsureRelay = vi.fn(async () => ({
  subscribe: vi.fn((filters: unknown[], opts: { onevent: (e: unknown) => void }) => {
    subscribeCalls.push({ filters, opts })
    return { close: vi.fn() }
  }),
}))

vi.mock('nostr-tools/pool', () => ({
  SimplePool: class MockSimplePool {
    publish = vi.fn().mockReturnValue([Promise.resolve()])
    querySync = mockQuerySync
    ensureRelay = mockEnsureRelay
    close = vi.fn()
  },
}))

import { NostrGatewayAdapter } from '@/adapters/nostr/nostr-gateway'
import { wrapEvent } from '@/adapters/nostr/internal/nostr-crypto'
import { NostrSessionController } from '@/adapters/nostr/internal/session-controller'

const key = () => {
  const sk = generateSecretKey()
  return { sk: bytesToHex(sk), pk: getPublicKey(sk) }
}

describe('NostrGatewayAdapter — a receive key of its own', () => {
  const identity = key()
  const inbox = key()
  const friend = key()
  let gateway: NostrGatewayAdapter

  beforeEach(async () => {
    vi.clearAllMocks()
    subscribeCalls.length = 0
    gateway = new NostrGatewayAdapter({ privateKeyHex: identity.sk })
    await gateway.connect(['wss://r.test'])
  })

  describe('fetchGiftWraps', () => {
    it('opens a wrap written to the receive key when given its secret, and tells who sent it', async () => {
      mockQuerySync.mockResolvedValue([wrapEvent(friend.sk, inbox.pk, 'hello via inbox', 14470)])

      const messages = await gateway.fetchGiftWraps({ recipientPubkey: inbox.pk, recipientSecret: inbox.sk, relays: ['wss://r.test'] })

      expect(messages).toHaveLength(1)
      expect(messages[0]).toMatchObject({ content: 'hello via inbox', sender: friend.pk, kind: 14470 })
    })

    it('asks the relays for wraps tagged with the receive key, not the wallet key', async () => {
      mockQuerySync.mockResolvedValue([])

      await gateway.fetchGiftWraps({ recipientPubkey: inbox.pk, recipientSecret: inbox.sk, relays: ['wss://r.test'] })

      expect(mockQuerySync).toHaveBeenCalledWith(['wss://r.test'], expect.objectContaining({ '#p': [inbox.pk] }), expect.anything())
    })

    it('does not open a wrap written to the receive key with the wallet key alone', async () => {
      mockQuerySync.mockResolvedValue([wrapEvent(friend.sk, inbox.pk, 'secret', 14470)])

      const messages = await gateway.fetchGiftWraps({ recipientPubkey: inbox.pk, relays: ['wss://r.test'] })

      expect(messages).toEqual([])
    })

    it('does not open it with the secret of another key either', async () => {
      mockQuerySync.mockResolvedValue([wrapEvent(friend.sk, inbox.pk, 'secret', 14470)])

      const messages = await gateway.fetchGiftWraps({ recipientPubkey: inbox.pk, recipientSecret: key().sk, relays: ['wss://r.test'] })

      expect(messages).toEqual([])
    })

    it('still opens a wrap written to the wallet key when no secret is given', async () => {
      mockQuerySync.mockResolvedValue([wrapEvent(friend.sk, identity.pk, 'to npub', 14)])

      const messages = await gateway.fetchGiftWraps({ recipientPubkey: identity.pk, relays: ['wss://r.test'] })

      expect(messages).toMatchObject([{ content: 'to npub', sender: friend.pk }])
    })
  })

  describe('subscribeGiftWraps', () => {
    it('delivers a live wrap written to the receive key when given its secret', async () => {
      const handler = vi.fn()
      gateway.subscribeGiftWraps({ recipientPubkey: inbox.pk, recipientSecret: inbox.sk }, handler)
      await vi.waitFor(() => expect(subscribeCalls.length).toBeGreaterThan(0))

      subscribeCalls[0].opts.onevent(wrapEvent(friend.sk, inbox.pk, 'live via inbox', 14471))

      expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: 'live via inbox', sender: friend.pk, kind: 14471 }))
    })

    it('subscribes to wraps tagged with the receive key', async () => {
      gateway.subscribeGiftWraps({ recipientPubkey: inbox.pk, recipientSecret: inbox.sk }, vi.fn())
      await vi.waitFor(() => expect(subscribeCalls.length).toBeGreaterThan(0))

      expect(subscribeCalls[0].filters).toEqual([expect.objectContaining({ kinds: [1059], '#p': [inbox.pk] })])
    })

    it('delivers it on the cursor path too, which is the one the app uses', async () => {
      const store = {
        markAttempt: vi.fn().mockResolvedValue(undefined),
        load: vi.fn().mockResolvedValue(null),
        markRelayEose: vi.fn().mockResolvedValue(undefined),
        markFullSync: vi.fn().mockResolvedValue(undefined),
      }
      const withCursor = new NostrGatewayAdapter({ privateKeyHex: identity.sk, cursorStore: store as never })
      await withCursor.connect(['wss://r.test'])
      const handler = vi.fn()

      withCursor.subscribeGiftWraps({ recipientPubkey: inbox.pk, recipientSecret: inbox.sk, cursor: { key: 'inbox-cursor' } }, handler)
      await vi.waitFor(() => expect(subscribeCalls.length).toBeGreaterThan(0))
      subscribeCalls[0].opts.onevent(wrapEvent(friend.sk, inbox.pk, 'via cursor path', 14470))

      expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: 'via cursor path', sender: friend.pk }))
    })

    it('drops a live wrap it cannot open, without telling the handler', async () => {
      const handler = vi.fn()
      gateway.subscribeGiftWraps({ recipientPubkey: inbox.pk }, handler) // no secret
      await vi.waitFor(() => expect(subscribeCalls.length).toBeGreaterThan(0))

      subscribeCalls[0].opts.onevent(wrapEvent(friend.sk, inbox.pk, 'secret', 14470))

      expect(handler).not.toHaveBeenCalled()
    })

    it('keeps opening wraps written to the wallet key when no secret is given', async () => {
      const handler = vi.fn()
      gateway.subscribeGiftWraps({ recipientPubkey: identity.pk }, handler)
      await vi.waitFor(() => expect(subscribeCalls.length).toBeGreaterThan(0))

      subscribeCalls[0].opts.onevent(wrapEvent(friend.sk, identity.pk, 'to npub', 14))

      expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: 'to npub' }))
    })
  })

  // The app runs on the session controller unless its kill switch is on, so this is the path real wraps take.
  describe('fetchGiftWraps on the session controller', () => {
    const collect = vi.spyOn(NostrSessionController.prototype, 'collectUntilEose')
    const controllerGateway = () => new NostrGatewayAdapter({ privateKeyHex: identity.sk, useSessionController: true })

    beforeEach(() => collect.mockReset())

    it('opens a wrap written to the receive key when given its secret', async () => {
      collect.mockResolvedValue({ events: [wrapEvent(friend.sk, inbox.pk, 'via controller', 14470)], eosed: [] })

      const messages = await controllerGateway().fetchGiftWraps({ recipientPubkey: inbox.pk, recipientSecret: inbox.sk, relays: ['wss://r.test'] })

      expect(messages).toHaveLength(1)
      expect(messages[0]).toMatchObject({ content: 'via controller', sender: friend.pk, kind: 14470 })
    })

    it('asks for wraps tagged with the receive key', async () => {
      collect.mockResolvedValue({ events: [], eosed: [] })

      await controllerGateway().fetchGiftWraps({ recipientPubkey: inbox.pk, recipientSecret: inbox.sk, relays: ['wss://r.test'] })

      expect(collect.mock.calls[0][0].filterFor('wss://r.test')).toMatchObject({ kinds: [1059], '#p': [inbox.pk] })
    })

    it('cannot open it with the wallet key alone, so the secret is what makes it readable', async () => {
      collect.mockResolvedValue({ events: [wrapEvent(friend.sk, inbox.pk, 'secret needed', 14470)], eosed: [] })

      const messages = await controllerGateway().fetchGiftWraps({ recipientPubkey: inbox.pk, relays: ['wss://r.test'] })

      expect(messages).toEqual([])
    })
  })
})
