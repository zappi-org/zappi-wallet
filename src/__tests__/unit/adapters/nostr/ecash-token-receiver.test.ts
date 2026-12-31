/**
 * EcashTokenReceiver unit tests — verifies the "discovery" flow with a mock
 * NostrGateway, mock store, and spy EventBus.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EcashTokenReceiver } from '@/adapters/nostr/ecash-token-receiver'
import {
  createIncomingRouter,
  createIncomingSubscription,
  createSeenFallback,
  type IncomingSubscription,
} from '@/composition/incoming-subscription'
import { createEventBus, type EventBus } from '@/core/events/event-bus'
import { InMemoryPendingTransferStore } from '../../../helpers/transfer-lifecycle.mock-store'
import type { NostrGateway, UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import type { TrustedMintProvider } from '@/core/ports/driven/trusted-mint-provider.port'
import type { IncomingReviewQueue } from '@/core/ports/driven/incoming-review-queue.port'
import type { TokenCodec } from '@/core/ports/driven/token-codec.port'
import type { RecoveryStore } from '@/core/ports/driven/recovery-store.port'
import { sat } from '@/core/domain/amount'
import { createReceiveRequest, type ReceiveRequest } from '@/core/domain/receive-request'

describe('EcashTokenReceiver', () => {
  let store: InMemoryPendingTransferStore
  let eventBus: EventBus
  let receiver: EcashTokenReceiver
  let incoming: IncomingSubscription
  let mockGateway: NostrGateway
  let giftWrapHandler: ((msg: UnwrappedMessage) => void) | null
  let mockProcessedStore: ProcessedStore
  let mockRecoveryStore: RecoveryStore
  let mockTrustedMintProvider: TrustedMintProvider
  let mockReviewQueue: IncomingReviewQueue
  let mockTokenCodec: TokenCodec
  // Who sends: a friend unless a test says otherwise.
  let senderRelation: { state: 'none' | 'outgoing' | 'incoming' | 'friend' | 'blocked' } | null
  // My requests by their ecash request id; an id not here is not mine.
  let myRequests: Map<string, ReceiveRequest>
  const requestRepo = { findByPaymentRef: async (ref: string) => myRequests.get(ref) ?? null }

  beforeEach(() => {
    senderRelation = { state: 'friend' }
    myRequests = new Map()
    store = new InMemoryPendingTransferStore()
    eventBus = createEventBus()
    giftWrapHandler = null

    mockProcessedStore = {
      exists: vi.fn().mockResolvedValue(false),
      save: vi.fn(),
      existsByTxId: vi.fn().mockResolvedValue(false),
      findById: vi.fn().mockResolvedValue(null),
      findByTxId: vi.fn().mockResolvedValue(null),
    }

    mockRecoveryStore = {
      isProcessed: vi.fn().mockResolvedValue(false),
    } as unknown as RecoveryStore

    mockTrustedMintProvider = {
      hasTrustedMint: vi.fn().mockResolvedValue(true),
    }

    mockReviewQueue = {
      enqueue: vi.fn().mockResolvedValue(undefined),
      listAll: vi.fn().mockResolvedValue([]),
      listByMint: vi.fn().mockResolvedValue([]),
      close: vi.fn(),
      hold: vi.fn(),
      listClosed: vi.fn().mockResolvedValue([]),
    }

    mockTokenCodec = {
      inspectCashuToken: vi.fn().mockReturnValue({
        mint: 'https://mint.test',
        amount: sat(10),
        memo: 'test memo',
      }),
      encodeCashuToken: vi.fn().mockReturnValue('cashuAencodedtoken'),
      isCashuToken: vi.fn(),
      isBolt11: vi.fn(),
      decodeBolt11: vi.fn(),
      isLightningAddress: vi.fn(),
      parseBitcoinUri: vi.fn(),
      decodePaymentRequest: vi.fn(),
      encodePaymentRequest: vi.fn(),
      createNostrPaymentRequest: vi.fn(),
      createDualTransportPaymentRequest: vi.fn(),
      buildUnifiedBitcoinUri: vi.fn(),
    } as unknown as TokenCodec

    mockGateway = {
      connect: vi.fn().mockResolvedValue(undefined),
      disconnect: vi.fn().mockResolvedValue(undefined),
      getRelayStatus: vi.fn().mockReturnValue([]),
      publish: vi.fn(),
      queryEvents: vi.fn().mockResolvedValue([]),
      subscribe: vi.fn().mockReturnValue(() => {}),
      sendPrivateDirectMessage: vi.fn().mockResolvedValue(undefined),
      sendGiftWrap: vi.fn(),
      fetchGiftWraps: vi.fn().mockResolvedValue([]),
      subscribeGiftWraps: vi.fn().mockImplementation((_params, handler) => {
        giftWrapHandler = handler
        return () => { giftWrapHandler = null }
      }),
    } as unknown as NostrGateway

    receiver = new EcashTokenReceiver(
      store,
      eventBus,
      mockProcessedStore,
      mockRecoveryStore,
      mockTrustedMintProvider,
      mockReviewQueue,
      mockTokenCodec,
      () => null,
      // Answers only for the sender the messages come from, so a lookup of any other key shows up.
      async (pk) => (pk === 'sender-pubkey' ? senderRelation : null),
      requestRepo,
    )
    incoming = createIncomingSubscription({
      gateway: mockGateway,
      route: createIncomingRouter(
        [{ matches: (m) => receiver.matches(m), handle: (m, ctx) => receiver.handleMessage(m, ctx) }],
        createSeenFallback(mockProcessedStore),
      ),
      getPersistentRelays: () => ['wss://persistent.test'],
    })
  })

  // ─── Start / Stop ───

  it('start subscribes to subscribeGiftWraps with the cursor spec', () => {
    incoming.start('test-pubkey')
    expect(mockGateway.subscribeGiftWraps).toHaveBeenCalledWith(
      {
        recipientPubkey: 'test-pubkey',
        // account-scoped key + persistent set used to judge full EOSE
        cursor: { key: 'giftwrap:test-pub', fullSyncTargets: ['wss://persistent.test'] },
      },
      expect.any(Function),
    )
  })

  it('stop unsubscribes', () => {
    incoming.start('test-pubkey')
    incoming.stop()
    expect(giftWrapHandler).toBeNull()
  })

  // ─── Message handling ───

  it('valid cashuA token received → creates PendingTransfer + saves to store + emits event', async () => {
    incoming.start('test-pubkey')

    const msg: UnwrappedMessage = {
      eventId: 'event-123',
      content: 'cashuAeyJt...',
      sender: 'sender-pubkey',
      kind: 14,
      createdAt: 0,
    }

    const received: Array<{ type: string; payload: unknown }> = []
    eventBus.on('incoming:received', (e) => {
      received.push({ type: e.type, payload: e.payload })
    })

    await giftWrapHandler?.(msg)

    const transfers = await store.listByTxId('event-123')
    expect(transfers).toHaveLength(1)
    expect(transfers[0].direction).toBe('incoming')
    expect(transfers[0].phase).toBe('preparing')
    expect(transfers[0].finality).toBe('deferred')
    expect(transfers[0].onExpiry).toBe('expire')

    const ref = transfers[0].transportRef as {
      eventId: string
      sender: string
      content: string
      token: string
    }
    expect(ref.eventId).toBe('event-123')
    expect(ref.sender).toBe('sender-pubkey')
    expect(ref.content).toBe('cashuAeyJt...')
    expect(ref.token).toBe('cashuAeyJt...')

    expect(received).toHaveLength(1)
  })

  it('attaches the open request id to a live raw token but not to a replayed one', async () => {
    const withOpenRequest = new EcashTokenReceiver(
      store, eventBus, mockProcessedStore, mockRecoveryStore,
      mockTrustedMintProvider, mockReviewQueue, mockTokenCodec,
      () => 'req-open',
      async () => senderRelation,
      requestRepo,
    )
    const raw = (eventId: string): UnwrappedMessage => ({ eventId, content: 'cashuAeyJt...', sender: 'sender-pubkey', kind: 14, createdAt: 0 })

    await withOpenRequest.handleMessage(raw('live-1'), { source: 'live' })
    await withOpenRequest.handleMessage(raw('replay-1'), { source: 'recovery' })

    const requestIdOf = async (eventId: string) =>
      ((await store.listByTxId(eventId))[0].transportRef as { requestId?: string }).requestId
    expect(await requestIdOf('live-1')).toBe('req-open')
    expect(await requestIdOf('replay-1')).toBeUndefined()
  })

  describe('who sent it', () => {
    const msg = (eventId: string): UnwrappedMessage => ({ eventId, content: 'cashuAeyJt...', sender: 'sender-pubkey', kind: 14, createdAt: 0 })

    it('a blocked sender is dropped: no transfer, no review, marked skipped', async () => {
      senderRelation = { state: 'blocked' }
      await receiver.handleMessage(msg('from-blocked'), { source: 'live' })

      expect(await store.listByTxId('from-blocked')).toHaveLength(0)
      expect(mockReviewQueue.enqueue).not.toHaveBeenCalled()
      expect(mockProcessedStore.save).toHaveBeenCalledWith(
        expect.objectContaining({ externalId: 'from-blocked', result: 'skipped' }),
      )
    })

    it.each([
      ['no relation', null],
      ['a request I sent that is still open', { state: 'outgoing' as const }],
      ['a request they sent that I have not answered', { state: 'incoming' as const }],
    ])('a stranger (%s) with a trusted mint waits for my say', async (_label, relation) => {
      senderRelation = relation
      await receiver.handleMessage(msg('from-stranger'), { source: 'live' })

      expect(await store.listByTxId('from-stranger')).toHaveLength(0)
      expect(mockReviewQueue.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ externalId: 'from-stranger', senderPubkey: 'sender-pubkey' }),
      )
    })

    it('a friend with a mint I have not trusted still waits for my say', async () => {
      vi.mocked(mockTrustedMintProvider.hasTrustedMint).mockResolvedValue(false)
      await receiver.handleMessage(msg('friend-new-mint'), { source: 'live' })

      expect(await store.listByTxId('friend-new-mint')).toHaveLength(0)
      expect(mockReviewQueue.enqueue).toHaveBeenCalled()
    })

    describe('a payment of a request I have open', () => {
      const open = (id: string, over: Partial<ReceiveRequest> = {}): ReceiveRequest => ({
        ...createReceiveRequest({
          id: `req-${id}`,
          amount: sat(10),
          accountId: 'https://mint.test',
          paymentMethods: [{ type: 'ecash', status: 'active', ref: id, encoded: 'creq', expiresAt: Date.now() + 60_000 }],
          createdAt: Date.now(),
          expiresAt: Date.now() + 60_000,
        }),
        ...over,
      })
      // What a payer who read my request sends: the token, with the request id in the message itself.
      const payment = (eventId: string, requestId: string): UnwrappedMessage => ({
        eventId,
        content: JSON.stringify({ type: 'cashu_token', token: 'cashuAeyJt...', request_id: requestId }),
        sender: 'sender-pubkey',
        kind: 14,
        createdAt: 0,
      })

      it('a stranger who names my open request is taken on its own', async () => {
        senderRelation = null
        myRequests.set('wallet-open', open('wallet-open'))
        await receiver.handleMessage(payment('pays-open', 'wallet-open'), { source: 'live' })

        expect(await store.listByTxId('pays-open')).toHaveLength(1)
        expect(mockReviewQueue.enqueue).not.toHaveBeenCalled()
      })

      it.each([
        ['an id that is not mine', () => {}],
        ['a request already paid', () => myRequests.set('wallet-open', open('wallet-open', { fulfillmentStatus: 'fulfilled' }))],
        ['a request that has expired', () => myRequests.set('wallet-open', open('wallet-open', { expiresAt: Date.now() - 1 }))],
        ['a request I cancelled', () => myRequests.set('wallet-open', open('wallet-open', { fulfillmentStatus: 'cancelled' }))],
      ])('%s waits for my say', async (_label, arrange) => {
        senderRelation = null
        arrange()
        await receiver.handleMessage(payment('pays-closed', 'wallet-open'), { source: 'live' })

        expect(await store.listByTxId('pays-closed')).toHaveLength(0)
        expect(mockReviewQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'pays-closed' }))
      })

      it('a bare token sent while my request is on screen waits: the id stamped on it came from the app, not the sender', async () => {
        senderRelation = null
        myRequests.set('req-open', open('req-open'))
        const withOpenRequest = new EcashTokenReceiver(
          store, eventBus, mockProcessedStore, mockRecoveryStore,
          mockTrustedMintProvider, mockReviewQueue, mockTokenCodec,
          () => 'req-open',
          async () => senderRelation,
          requestRepo,
        )
        await withOpenRequest.handleMessage(msg('unasked-token'), { source: 'live' })

        expect(await store.listByTxId('unasked-token')).toHaveLength(0)
        expect(mockReviewQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'unasked-token', requestId: 'req-open' }))
      })

      it('a payment of less than was asked waits, so a 1 sat token cannot settle a 100 sat request', async () => {
        senderRelation = null
        myRequests.set('wallet-open', open('wallet-open', { amount: sat(100) }))
        await receiver.handleMessage(payment('pays-short', 'wallet-open'), { source: 'live' })

        expect(await store.listByTxId('pays-short')).toHaveLength(0)
        expect(mockReviewQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'pays-short' }))
      })

      it('a payment of more than was asked is taken', async () => {
        senderRelation = null
        myRequests.set('wallet-open', open('wallet-open', { amount: sat(5) }))
        await receiver.handleMessage(payment('pays-more', 'wallet-open'), { source: 'live' })

        expect(await store.listByTxId('pays-more')).toHaveLength(1)
      })

      it('a second payment of the same request waits, even if both arrive together', async () => {
        senderRelation = null
        myRequests.set('wallet-open', open('wallet-open'))
        await Promise.all([
          receiver.handleMessage(payment('first-pay', 'wallet-open'), { source: 'live' }),
          receiver.handleMessage(payment('second-pay', 'wallet-open'), { source: 'live' }),
        ])

        const taken = (await store.listByTxId('first-pay')).length + (await store.listByTxId('second-pay')).length
        expect(taken).toBe(1)
        expect(mockReviewQueue.enqueue).toHaveBeenCalledTimes(1)
      })

      it('the same payment tried again after a failed write is not turned away by its own claim', async () => {
        senderRelation = null
        myRequests.set('wallet-open', open('wallet-open'))
        vi.mocked(mockProcessedStore.save).mockRejectedValueOnce(new Error('disk'))
        await expect(receiver.handleMessage(payment('same-pay', 'wallet-open'), { source: 'live' })).rejects.toThrow('disk')
        expect(await store.listByTxId('same-pay')).toHaveLength(0)

        await receiver.handleMessage(payment('same-pay', 'wallet-open'), { source: 'recovery' })

        expect(await store.listByTxId('same-pay')).toHaveLength(1)
        expect(mockReviewQueue.enqueue).not.toHaveBeenCalled()
      })

      it('a payment naming the id of a bolt11 quote waits: only my ecash request counts', async () => {
        senderRelation = null
        myRequests.set('quote-1', {
          ...open('wallet-open'),
          paymentMethods: [{ type: 'bolt11', status: 'active', ref: 'quote-1', encoded: 'lnbc', expiresAt: Date.now() + 60_000 }],
        })
        await receiver.handleMessage(payment('pays-quote', 'quote-1'), { source: 'live' })

        expect(await store.listByTxId('pays-quote')).toHaveLength(0)
        expect(mockReviewQueue.enqueue).toHaveBeenCalled()
      })

      it('a payment naming an ecash method that has expired waits, though the request is still open', async () => {
        senderRelation = null
        const request = open('wallet-open')
        myRequests.set('wallet-open', {
          ...request,
          paymentMethods: request.paymentMethods.map((m) => ({ ...m, status: 'expired' as const })),
        })
        await receiver.handleMessage(payment('pays-expired-method', 'wallet-open'), { source: 'live' })

        expect(await store.listByTxId('pays-expired-method')).toHaveLength(0)
        expect(mockReviewQueue.enqueue).toHaveBeenCalled()
      })

      it('a request id that is not a string never reaches the lookup, and the token waits', async () => {
        senderRelation = null
        const lookups = vi.fn(async () => null)
        const guarded = new EcashTokenReceiver(
          store, eventBus, mockProcessedStore, mockRecoveryStore,
          mockTrustedMintProvider, mockReviewQueue, mockTokenCodec,
          () => null,
          async () => senderRelation,
          { findByPaymentRef: lookups },
        )
        const odd: UnwrappedMessage = {
          eventId: 'odd-id',
          content: JSON.stringify({ type: 'cashu_token', token: 'cashuAeyJt...', request_id: true }),
          sender: 'sender-pubkey',
          kind: 14,
          createdAt: 0,
        }
        await guarded.handleMessage(odd, { source: 'live' })

        expect(lookups).not.toHaveBeenCalled()
        expect(mockReviewQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'odd-id' }))
      })

      it('a payment in the Cashu JSON format that names my open request is taken as well', async () => {
        senderRelation = null
        myRequests.set('wallet-open', open('wallet-open'))
        const json: UnwrappedMessage = {
          eventId: 'json-pay',
          content: JSON.stringify({ id: 'wallet-open', mint: 'https://mint.test', unit: 'sat', proofs: [{ amount: 10, id: 'k', secret: 's', C: 'c' }] }),
          sender: 'sender-pubkey',
          kind: 14,
          createdAt: 0,
        }
        await receiver.handleMessage(json, { source: 'live' })

        expect(await store.listByTxId('json-pay')).toHaveLength(1)
        expect(mockReviewQueue.enqueue).not.toHaveBeenCalled()
      })

      it('a mint I have not trusted still waits, even for my own request', async () => {
        senderRelation = null
        myRequests.set('wallet-open', open('wallet-open'))
        vi.mocked(mockTrustedMintProvider.hasTrustedMint).mockResolvedValue(false)
        await receiver.handleMessage(payment('pays-new-mint', 'wallet-open'), { source: 'live' })

        expect(await store.listByTxId('pays-new-mint')).toHaveLength(0)
        expect(mockReviewQueue.enqueue).toHaveBeenCalled()
      })

      it('a blocked sender is dropped even when the token pays my open request', async () => {
        senderRelation = { state: 'blocked' }
        myRequests.set('wallet-open', open('wallet-open'))
        await receiver.handleMessage(payment('blocked-pays', 'wallet-open'), { source: 'live' })

        expect(await store.listByTxId('blocked-pays')).toHaveLength(0)
        expect(mockReviewQueue.enqueue).not.toHaveBeenCalled()
        expect(mockProcessedStore.save).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'blocked-pays', result: 'skipped' }))
      })

      it('a failed read of my requests marks nothing, so a replay decides again', async () => {
        senderRelation = null
        const failing = new EcashTokenReceiver(
          store, eventBus, mockProcessedStore, mockRecoveryStore,
          mockTrustedMintProvider, mockReviewQueue, mockTokenCodec,
          () => null,
          async () => senderRelation,
          { findByPaymentRef: async () => { throw new Error('db') } },
        )
        await expect(failing.handleMessage(payment('read-fails', 'wallet-open'), { source: 'live' })).rejects.toThrow('db')

        expect(mockProcessedStore.save).not.toHaveBeenCalled()
        expect(mockReviewQueue.enqueue).not.toHaveBeenCalled()
      })
    })

    it('a failed lookup of the relation marks nothing, so a replay decides again', async () => {
      const failing = new EcashTokenReceiver(
        store, eventBus, mockProcessedStore, mockRecoveryStore,
        mockTrustedMintProvider, mockReviewQueue, mockTokenCodec,
        () => null,
        async () => { throw new Error('db') },
        requestRepo,
      )
      await expect(failing.handleMessage(msg('lookup-fails'), { source: 'live' })).rejects.toThrow('db')

      expect(mockProcessedStore.save).not.toHaveBeenCalled()
      expect(mockReviewQueue.enqueue).not.toHaveBeenCalled()
    })
  })

  it('does not create a duplicate for an already-processed eventId', async () => {
    vi.mocked(mockProcessedStore.exists).mockResolvedValue(true)
    incoming.start('test-pubkey')

    const msg: UnwrappedMessage = {
      eventId: 'event-123',
      content: 'cashuAeyJt...',
      sender: 'sender-pubkey',
      kind: 14,
      createdAt: 0,
    }

    await giftWrapHandler?.(msg)

    const transfers = await store.listByTxId('event-123')
    expect(transfers).toHaveLength(0)
  })

  it('does not create a duplicate when already in the TLS store', async () => {
    incoming.start('test-pubkey')

    const msg: UnwrappedMessage = {
      eventId: 'event-123',
      content: 'cashuAeyJt...',
      sender: 'sender-pubkey',
      kind: 14,
      createdAt: 0,
    }

    await giftWrapHandler?.(msg)
    await giftWrapHandler?.(msg)

    const transfers = await store.listByTxId('event-123')
    expect(transfers).toHaveLength(1)
  })

  it('an untrusted mint is enqueued to the review queue and no transfer is created', async () => {
    vi.mocked(mockTrustedMintProvider.hasTrustedMint).mockResolvedValue(false)
    incoming.start('test-pubkey')

    const msg: UnwrappedMessage = {
      eventId: 'event-untrusted',
      content: 'cashuAeyJt...',
      sender: 'sender-pubkey',
      kind: 14,
      createdAt: 0,
    }

    await giftWrapHandler?.(msg)

    const transfers = await store.listByTxId('event-untrusted')
    expect(transfers).toHaveLength(0)
    expect(mockReviewQueue.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        externalId: 'event-untrusted',
        source: 'gift-wrap',
      }),
    )

    // Ordering contract: the durable enqueue must happen before the processed
    // mark — reversed, a crash between mark and enqueue lets replay hit dedup and
    // the token is lost forever. This assertion guards against regressing to mark-first.
    const enqueueOrder = vi.mocked(mockReviewQueue.enqueue).mock.invocationCallOrder[0]
    const markOrder = vi.mocked(mockProcessedStore.save).mock.invocationCallOrder[0]
    expect(enqueueOrder).toBeLessThan(markOrder)
    expect(mockProcessedStore.save).toHaveBeenCalledWith(
      expect.objectContaining({ externalId: 'event-untrusted', result: 'pending' }),
    )
  })

  it('does not save an invalid payload', async () => {
    incoming.start('test-pubkey')

    const msg: UnwrappedMessage = {
      eventId: 'event-789',
      content: 'just some text',
      sender: 'sender-pubkey',
      kind: 14,
      createdAt: 0,
    }

    await giftWrapHandler?.(msg)

    const transfers = await store.listByTxId('event-789')
    expect(transfers).toHaveLength(0)
  })

  it('matches ecash tokens and nothing else', () => {
    expect(receiver.matches({ eventId: 'e', content: 'cashuAeyJt...', sender: 's', kind: 14, createdAt: 0 })).toBe(true)
    expect(receiver.matches({ eventId: 'e', content: 'just some text', sender: 's', kind: 14, createdAt: 0 })).toBe(false)
  })

  it('records an unrecognised payload as seen, not skipped, so a later handler can take it', async () => {
    incoming.start('test-pubkey')

    await giftWrapHandler?.({ eventId: 'event-seen', content: 'just some text', sender: 'sender-pubkey', kind: 14, createdAt: 0 })

    expect(mockProcessedStore.save).toHaveBeenCalledWith(
      expect.objectContaining({ externalId: 'event-seen', result: 'seen' }),
    )
  })

  it('also receives a JSON-format token', async () => {
    incoming.start('test-pubkey')

    const msg: UnwrappedMessage = {
      eventId: 'event-json',
      content: JSON.stringify({
        mint: 'https://mint.test',
        proofs: [{ C: 'c', amount: 10 }],
      }),
      sender: 'sender-pubkey',
      kind: 14,
      createdAt: 0,
    }

    await giftWrapHandler?.(msg)

    const transfers = await store.listByTxId('event-json')
    expect(transfers).toHaveLength(1)
    expect(transfers[0].direction).toBe('incoming')
  })
})
