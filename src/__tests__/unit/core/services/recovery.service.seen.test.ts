/**
 * Characterization: RecoveryService records every gift wrap it cannot parse as a token as `seen`,
 * in both the recovery store and the processed store — bypassing the incoming router.
 */
import { describe, it, expect, vi } from 'vitest'
import { RecoveryService } from '@/core/services/recovery.service'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { RecoveryStore } from '@/core/ports/driven/recovery-store.port'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import type { FailedIncomingStore } from '@/core/ports/driven/failed-incoming-store.port'
import type { TokenReceiver } from '@/core/ports/driven/token-receiver.port'
import type { TrustedMintProvider } from '@/core/ports/driven/trusted-mint-provider.port'
import type { IncomingReviewQueue } from '@/core/ports/driven/incoming-review-queue.port'
import type { TokenCodec } from '@/core/ports/driven/token-codec.port'
import type { AnchorStore } from '@/core/ports/driven/anchor.port'

const PUBKEY = 'b'.repeat(64)

describe('RecoveryService with a non-token gift wrap', () => {
  it('marks it seen (not skipped) in recoveryStore and processedStore', async () => {
    const nostr = {
      fetchGiftWraps: vi.fn().mockResolvedValue([
        { eventId: 'card-1', sender: 's', content: JSON.stringify({ type: 'contact-card' }) },
      ]),
      sendGiftWrap: vi.fn().mockResolvedValue({ id: 'a' }),
    } as unknown as NostrGateway
    const anchorStore: AnchorStore = {
      getCachedAnchor: vi.fn().mockReturnValue({ timestamp: Math.floor(Date.now() / 1000), eventId: 'e', cachedAt: Date.now() }),
      setCachedAnchor: vi.fn(),
      clearCachedAnchor: vi.fn(),
    }
    const recoveryStore: RecoveryStore = {
      getAnchor: vi.fn().mockResolvedValue(null),
      saveAnchor: vi.fn().mockResolvedValue(undefined),
      isProcessed: vi.fn().mockResolvedValue(false),
      markProcessed: vi.fn().mockResolvedValue(undefined),
    }
    const processedStore = {
      save: vi.fn().mockResolvedValue(undefined),
      exists: vi.fn().mockResolvedValue(false),
    } as unknown as ProcessedStore
    const failed = {
      getRetryable: vi.fn().mockResolvedValue([]), findAll: vi.fn().mockResolvedValue([]),
      save: vi.fn(), update: vi.fn(), delete: vi.fn(), markAsNonRetryable: vi.fn(), cleanupNonRetryable: vi.fn(),
    } as unknown as FailedIncomingStore

    const service = new RecoveryService(
      nostr, anchorStore, recoveryStore, failed,
      { receiveToken: vi.fn() } as unknown as TokenReceiver,
      { hasTrustedMint: vi.fn().mockResolvedValue(true) } as unknown as TrustedMintProvider,
      { enqueue: vi.fn() } as unknown as IncomingReviewQueue,
      { inspectCashuToken: vi.fn(), encodeCashuToken: vi.fn() } as unknown as TokenCodec,
      undefined,
      processedStore,
    )
    await service.syncAll({ privateKey: 'a'.repeat(64), publicKey: PUBKEY, relays: ['wss://r'] })

    expect(recoveryStore.markProcessed).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'card-1', result: 'seen' }))
    expect(processedStore.save).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'card-1', result: 'seen' }))
  })
})
