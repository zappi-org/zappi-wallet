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

  beforeEach(() => {
    senderRelation = { state: 'friend' }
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
      remove: vi.fn().mockResolvedValue(undefined),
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
      async () => senderRelation,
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
        expect.objectContaining({ externalId: 'from-stranger', senderPubkey: 'sender-pubkey', reason: 'sender' }),
      )
    })

    it('a stranger on a mint I have not trusted waits for the sender, not the mint', async () => {
      senderRelation = null
      vi.mocked(mockTrustedMintProvider.hasTrustedMint).mockResolvedValue(false)
      await receiver.handleMessage(msg('stranger-new-mint'), { source: 'live' })

      expect(mockReviewQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ reason: 'sender' }))
    })

    it('a friend with a mint I have not trusted still waits for my say', async () => {
      vi.mocked(mockTrustedMintProvider.hasTrustedMint).mockResolvedValue(false)
      await receiver.handleMessage(msg('friend-new-mint'), { source: 'live' })

      expect(await store.listByTxId('friend-new-mint')).toHaveLength(0)
      expect(mockReviewQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ reason: 'mint' }))
    })

    it('a stranger waits for my say even while I have a request open: the open request id proves nothing', async () => {
      senderRelation = null
      const withOpenRequest = new EcashTokenReceiver(
        store, eventBus, mockProcessedStore, mockRecoveryStore,
        mockTrustedMintProvider, mockReviewQueue, mockTokenCodec,
        () => 'req-open',
        async () => senderRelation,
      )
      await withOpenRequest.handleMessage(msg('unasked-token'), { source: 'live' })

      expect(await store.listByTxId('unasked-token')).toHaveLength(0)
      expect(mockReviewQueue.enqueue).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'unasked-token', requestId: 'req-open' }))
    })

    it('a failed lookup of the relation marks nothing, so a replay decides again', async () => {
      const failing = new EcashTokenReceiver(
        store, eventBus, mockProcessedStore, mockRecoveryStore,
        mockTrustedMintProvider, mockReviewQueue, mockTokenCodec,
        () => null,
        async () => { throw new Error('db') },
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
