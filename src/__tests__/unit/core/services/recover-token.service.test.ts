import { describe, it, expect, vi, beforeEach } from 'vitest'
import { RecoveryService } from '@/core/services/recovery.service'
import type { AnchorStore } from '@/core/ports/driven/anchor.port'
import type { RecoveryStore } from '@/core/ports/driven/recovery-store.port'
import type { FailedIncomingStore } from '@/core/ports/driven/failed-incoming-store.port'
import type { TokenReceiver } from '@/core/ports/driven/token-receiver.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { TrustedMintProvider } from '@/core/ports/driven/trusted-mint-provider.port'
import type { IncomingReviewQueue } from '@/core/ports/driven/incoming-review-queue.port'
import type { TokenCodec } from '@/core/ports/driven/token-codec.port'

function encodeBase64Url(value: string): string {
  return btoa(value)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

function makeCashuToken(mintUrl = 'https://mint.test', amount = 100): string {
  const payload = {
    token: [
      {
        mint: mintUrl,
        proofs: [
          { amount, secret: 'secret-1', C: 'C-1', id: 'keyset-1' },
        ],
      },
    ],
  }

  return `cashuA${encodeBase64Url(JSON.stringify(payload))}`
}

// ─── Fixtures ───

const DIRECT_TOKEN = makeCashuToken()

const DIRECT_TOKEN_RUMOR = JSON.stringify({
  kind: 14,
  tags: [['cashu', DIRECT_TOKEN]],
  content: '',
  pubkey: 'sender-pubkey',
  created_at: 1700000000,
})

const NON_TOKEN_RUMOR = JSON.stringify({
  kind: 14,
  tags: [],
  content: 'just a message',
  pubkey: 'sender-pubkey',
  created_at: 1700000000,
})

// ─── Mocks ───

function createMocks() {
  const nostr = {
    fetchGiftWraps: vi.fn().mockResolvedValue([]),
    sendGiftWrap: vi.fn().mockResolvedValue({ id: 'event-1' }),
  } as unknown as NostrGateway

  const anchorStore: AnchorStore = {
    getCachedAnchor: vi.fn().mockReturnValue(null),
    setCachedAnchor: vi.fn(),
    clearCachedAnchor: vi.fn(),
  }

  const recoveryStore: RecoveryStore = {
    getAnchor: vi.fn().mockResolvedValue(null),
    saveAnchor: vi.fn().mockResolvedValue(undefined),
    isProcessed: vi.fn().mockResolvedValue(false),
    markProcessed: vi.fn().mockResolvedValue(undefined),
  }

  const failedIncomingStore: FailedIncomingStore = {
    save: vi.fn().mockResolvedValue(undefined),
    getRetryable: vi.fn().mockResolvedValue([]),
    update: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    findAll: vi.fn().mockResolvedValue([]),
    markAsNonRetryable: vi.fn().mockResolvedValue(undefined),
    cleanupNonRetryable: vi.fn().mockResolvedValue(undefined),
  }

  const tokenReceiver: TokenReceiver = {
    receiveToken: vi.fn().mockResolvedValue({
      ok: true,
      value: { amount: 100, transactionId: 'tx-1' },
    }),
  }

  const trustedMintProvider: TrustedMintProvider = {
    hasTrustedMint: vi.fn().mockResolvedValue(true),
  }

  const incomingReviewQueue: IncomingReviewQueue = {
    enqueue: vi.fn().mockResolvedValue(undefined),
    listAll: vi.fn().mockResolvedValue([]),
    listByMint: vi.fn().mockResolvedValue([]),
    remove: vi.fn().mockResolvedValue(undefined),
  }

  const receiveRequest = {
    settleByPaymentRef: vi.fn().mockResolvedValue(null),
  }

  const tokenCodec = {
    encodeCashuToken: vi.fn().mockReturnValue('cashuBencoded'),
    inspectCashuToken: vi.fn().mockReturnValue({
      mint: 'https://mint.test',
      amount: { value: 100n, unit: 'sat' },
      memo: undefined,
    }),
  } as unknown as TokenCodec

  return { nostr, anchorStore, recoveryStore, failedIncomingStore, tokenReceiver, trustedMintProvider, incomingReviewQueue, tokenCodec, receiveRequest }
}

// ─── Tests ───

describe('RecoveryService', () => {
  let service: RecoveryService
  let mocks: ReturnType<typeof createMocks>

  beforeEach(() => {
    vi.clearAllMocks()
    mocks = createMocks()
    service = new RecoveryService(
      mocks.nostr,
      mocks.anchorStore,
      mocks.recoveryStore,
      mocks.failedIncomingStore,
      mocks.tokenReceiver,
      mocks.trustedMintProvider,
      mocks.incomingReviewQueue,
      mocks.tokenCodec,
      mocks.receiveRequest,
    )
  })

  // ─── reconstructState ───

  describe('reconstructState', () => {
    const params = {
      privateKey: 'priv-hex',
      publicKey: 'pub-hex',
      relays: ['wss://relay.test'],
    }

    it('processes direct token and receives ecash', async () => {
      vi.mocked(mocks.nostr.fetchGiftWraps).mockResolvedValue([
        { eventId: 'ev-1', content: DIRECT_TOKEN_RUMOR, sender: 'sender-pubkey' },
      ])

      const result = await service.reconstructState(params)

      expect(result.eventsProcessed).toBe(1)
      expect(result.tokensReceived).toBe(1)
      expect(result.amountReceived).toBe(100)
      expect(result.errors).toEqual([])
      expect(mocks.tokenReceiver.receiveToken).toHaveBeenCalledWith(DIRECT_TOKEN)
    })

    it('skips already processed events', async () => {
      vi.mocked(mocks.nostr.fetchGiftWraps).mockResolvedValue([
        { eventId: 'ev-1', content: DIRECT_TOKEN_RUMOR, sender: 'sender-pubkey' },
      ])
      vi.mocked(mocks.recoveryStore.isProcessed).mockResolvedValue(true)

      const result = await service.reconstructState(params)

      expect(result.eventsProcessed).toBe(0)
      expect(mocks.tokenReceiver.receiveToken).not.toHaveBeenCalled()
    })

    it('records non-token messages as seen', async () => {
      vi.mocked(mocks.nostr.fetchGiftWraps).mockResolvedValue([
        { eventId: 'ev-1', content: NON_TOKEN_RUMOR, sender: 'sender-pubkey' },
      ])

      const result = await service.reconstructState(params)

      expect(result.eventsProcessed).toBe(0)
      expect(result.tokensReceived).toBe(0)
      expect(mocks.recoveryStore.markProcessed).toHaveBeenCalledWith(
        expect.objectContaining({ externalId: 'ev-1', result: 'seen' }),
      )
    })

    it('marks a token-shaped payload that cannot be materialized as skipped, not seen', async () => {
      vi.mocked(mocks.tokenCodec.encodeCashuToken).mockImplementation(() => {
        throw new Error('bad proofs')
      })
      vi.mocked(mocks.nostr.fetchGiftWraps).mockResolvedValue([
        {
          eventId: 'ev-bad',
          content: JSON.stringify({ mint: 'https://mint.test', proofs: [{ C: 'c', amount: 1 }] }),
          sender: 'sender-pubkey',
        },
      ])

      await service.reconstructState(params)

      expect(mocks.recoveryStore.markProcessed).toHaveBeenCalledWith(
        expect.objectContaining({ externalId: 'ev-bad', result: 'skipped' }),
      )
    })

    it('queues failed retryable incoming', async () => {
      vi.mocked(mocks.nostr.fetchGiftWraps).mockResolvedValue([
        { eventId: 'ev-1', content: DIRECT_TOKEN_RUMOR, sender: 'sender-pubkey' },
      ])
      vi.mocked(mocks.tokenReceiver.receiveToken).mockResolvedValue({
        ok: false,
        error: { code: 'MINT_OFFLINE', message: 'Mint offline', isRetryable: true },
      })

      const result = await service.reconstructState(params)

      expect(result.failedIncomings).toBe(1)
      expect(mocks.failedIncomingStore.save).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: DIRECT_TOKEN,
          isRetryable: true,
        }),
      )
    })

    it('processes NUT-18 JSON proof payloads recovered from relays', async () => {
      vi.mocked(mocks.nostr.fetchGiftWraps).mockResolvedValue([
        {
          eventId: 'ev-json',
          sender: 'sender-pubkey',
          content: JSON.stringify({
            id: 'request-1',
            mint: 'https://mint.test',
            unit: 'sat',
            proofs: [
              { id: 'keyset-1', amount: 77, secret: 'secret-1', C: 'C-1' },
            ],
          }),
        },
      ])

      const result = await service.reconstructState(params)

      expect(result.eventsProcessed).toBe(1)
      expect(result.tokensReceived).toBe(1)
      expect(mocks.tokenCodec.encodeCashuToken).toHaveBeenCalledWith({
        mint: 'https://mint.test',
        unit: 'sat',
        proofs: [
          { id: 'keyset-1', amount: 77, secret: 'secret-1', C: 'C-1' },
        ],
        memo: undefined,
      })
      expect(mocks.tokenReceiver.receiveToken).toHaveBeenCalledWith('cashuBencoded')
    })

    it('queues untrusted mint tokens for manual review instead of auto-receiving', async () => {
      vi.mocked(mocks.nostr.fetchGiftWraps).mockResolvedValue([
        { eventId: 'ev-1', content: DIRECT_TOKEN_RUMOR, sender: 'sender-pubkey' },
      ])
      vi.mocked(mocks.trustedMintProvider.hasTrustedMint).mockResolvedValue(false)

      const result = await service.reconstructState(params)

      expect(result.eventsProcessed).toBe(1)
      expect(result.tokensReceived).toBe(0)
      expect(mocks.tokenReceiver.receiveToken).not.toHaveBeenCalled()
      expect(mocks.incomingReviewQueue.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          externalId: 'ev-1',
          source: 'recovery',
          token: expect.objectContaining({
            token: DIRECT_TOKEN,
            mintUrl: 'https://mint.test',
            amount: { value: 100n, unit: 'sat' },
          }),
        }),
      )
      expect(mocks.recoveryStore.markProcessed).not.toHaveBeenCalledWith(
        expect.objectContaining({ externalId: 'ev-1', result: 'success' }),
      )
    })

    it('marks processed only AFTER the durable enqueue for untrusted tokens (ordering contract)', async () => {
      // Ordering contract: durable enqueue → mark processed. The reverse
      // regresses — a crash between marking and enqueue makes replay hit
      // dedup and permanently lose the token.
      const processedStore = {
        save: vi.fn().mockResolvedValue(undefined),
        exists: vi.fn().mockResolvedValue(false),
        existsByTxId: vi.fn().mockResolvedValue(false),
        findById: vi.fn().mockResolvedValue(null),
        findByTxId: vi.fn().mockResolvedValue(null),
      }
      const serviceWithStore = new RecoveryService(
        mocks.nostr,
        mocks.anchorStore,
        mocks.recoveryStore,
        mocks.failedIncomingStore,
        mocks.tokenReceiver,
        mocks.trustedMintProvider,
        mocks.incomingReviewQueue,
        mocks.tokenCodec,
        mocks.receiveRequest,
        processedStore,
      )
      vi.mocked(mocks.nostr.fetchGiftWraps).mockResolvedValue([
        { eventId: 'ev-order', content: DIRECT_TOKEN_RUMOR, sender: 'sender-pubkey' },
      ])
      vi.mocked(mocks.trustedMintProvider.hasTrustedMint).mockResolvedValue(false)

      await serviceWithStore.reconstructState(params)

      expect(mocks.incomingReviewQueue.enqueue).toHaveBeenCalledTimes(1)
      expect(processedStore.save).toHaveBeenCalledWith(
        expect.objectContaining({ externalId: 'ev-order', result: 'pending' }),
      )
      const enqueueOrder = vi.mocked(mocks.incomingReviewQueue.enqueue).mock.invocationCallOrder[0]
      const markOrder = processedStore.save.mock.invocationCallOrder[0]
      expect(enqueueOrder).toBeLessThan(markOrder)
    })

    it('does not queue non-retryable failure', async () => {
      vi.mocked(mocks.nostr.fetchGiftWraps).mockResolvedValue([
        { eventId: 'ev-1', content: DIRECT_TOKEN_RUMOR, sender: 'sender-pubkey' },
      ])
      vi.mocked(mocks.tokenReceiver.receiveToken).mockResolvedValue({
        ok: false,
        error: { code: 'TOKEN_SPENT', message: 'Already spent', isRetryable: false },
      })

      const result = await service.reconstructState(params)

      expect(result.failedIncomings).toBe(0)
      expect(mocks.failedIncomingStore.save).not.toHaveBeenCalled()
    })

    it('prevents concurrent sync', async () => {
      vi.mocked(mocks.nostr.fetchGiftWraps).mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve([]), 100)),
      )

      const [, r2] = await Promise.all([
        service.reconstructState(params),
        service.reconstructState(params),
      ])

      expect(r2.errors).toContain('Sync already in progress')
    })

    it('updates anchor after reconstruction', async () => {
      vi.mocked(mocks.nostr.fetchGiftWraps).mockResolvedValue([])

      await service.reconstructState(params)

      expect(mocks.recoveryStore.saveAnchor).toHaveBeenCalledWith(
        expect.objectContaining({ timestamp: expect.any(Number) }),
      )
    })
  })

  // ─── retryFailedIncomings ───

  describe('retryFailedIncomings', () => {
    it('retries and succeeds', async () => {
      vi.mocked(mocks.failedIncomingStore.getRetryable).mockResolvedValue([
        {
          id: 'item-1',
          payload: 'cashuBtoken',
          accountId: 'https://mint.test',
          amount: 100,
          error: '',
          errorCode: '',
          isRetryable: true,
          attemptCount: 1,
          lastAttemptAt: 0,
          createdAt: Date.now(),
        },
      ])

      const result = await service.retryFailedIncomings()

      expect(result.succeeded).toBe(1)
      expect(result.failed).toBe(0)
      expect(mocks.failedIncomingStore.delete).toHaveBeenCalledWith('item-1')
    })

    it('handles retry failure', async () => {
      vi.mocked(mocks.failedIncomingStore.getRetryable).mockResolvedValue([
        {
          id: 'item-1',
          payload: 'cashuBtoken',
          accountId: 'https://mint.test',
          amount: 100,
          error: '',
          errorCode: '',
          isRetryable: true,
          attemptCount: 1,
          lastAttemptAt: 0,
          createdAt: Date.now(),
        },
      ])
      vi.mocked(mocks.tokenReceiver.receiveToken).mockResolvedValue({
        ok: false,
        error: { code: 'MINT_OFFLINE', message: 'Still offline', isRetryable: true },
      })

      const result = await service.retryFailedIncomings()

      expect(result.succeeded).toBe(0)
      expect(result.failed).toBe(1)
      expect(mocks.failedIncomingStore.update).toHaveBeenCalledWith('item-1', expect.objectContaining({
        attemptCount: 2,
      }))
    })

    it('retries lifecycle-only failed incoming settlements without re-redeeming the token', async () => {
      vi.mocked(mocks.failedIncomingStore.getRetryable).mockResolvedValue([
        {
          id: 'item-1',
          payload: 'cashuBtoken',
          accountId: 'https://mint.test',
          amount: 100,
          error: 'write failed',
          errorCode: 'RECEIVE_REQUEST_SETTLEMENT_FAILED',
          isRetryable: true,
          attemptCount: 1,
          lastAttemptAt: 0,
          createdAt: Date.now(),
          redeemSucceeded: true,
          receiveRequestPaymentRef: 'request-1',
          receiveRequestMethod: 'ecash',
        },
      ])

      const result = await service.retryFailedIncomings()

      expect(result.succeeded).toBe(1)
      expect(result.failed).toBe(0)
      expect(mocks.receiveRequest.settleByPaymentRef).toHaveBeenCalledWith('request-1', 'ecash')
      expect(mocks.tokenReceiver.receiveToken).not.toHaveBeenCalled()
      expect(mocks.failedIncomingStore.delete).toHaveBeenCalledWith('item-1')
    })
  })

  // ─── getSyncStatus ───

  describe('getSyncStatus', () => {
    it('returns status with pending retries', async () => {
      vi.mocked(mocks.recoveryStore.getAnchor).mockResolvedValue({
        timestamp: 1700000000,
        updatedAt: Date.now(),
      })
      vi.mocked(mocks.failedIncomingStore.getRetryable).mockResolvedValue([
        { id: 'item-1' } as never,
      ])

      const status = await service.getSyncStatus()

      expect(status.hasAnchor).toBe(true)
      expect(status.pendingRetries).toBe(1)
      expect(status.isSyncing).toBe(false)
    })
  })
})
