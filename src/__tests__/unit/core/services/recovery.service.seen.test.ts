/**
 * RecoveryService only fetches: every gift wrap goes to the router (handlers or its seen fallback).
 */
import { describe, it, expect, vi } from 'vitest'
import { RecoveryService } from '@/core/services/recovery.service'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { RecoveryStore } from '@/core/ports/driven/recovery-store.port'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import type { FailedIncomingStore } from '@/core/ports/driven/failed-incoming-store.port'
import type { TokenReceiver } from '@/core/ports/driven/token-receiver.port'
import type { AnchorStore } from '@/core/ports/driven/anchor.port'
import type { IncomingMessageSink } from '@/core/ports/driven/incoming-message-sink.port'

const PUBKEY = 'b'.repeat(64)
const CARD = { eventId: 'card-1', sender: 's', content: JSON.stringify({ type: 'contact-card' }) }

function build(
  messages: Array<{ eventId: string; sender: string; content: string }>,
  sink: IncomingMessageSink,
) {
  const nostr = {
    fetchGiftWraps: vi.fn().mockResolvedValue(messages),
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
    sink,
    undefined,
    processedStore,
  )
  const sync = () => service.syncAll({ privateKey: 'a'.repeat(64), publicKey: PUBKEY, relays: ['wss://r'] })
  return { sync, recoveryStore, processedStore }
}

describe('RecoveryService with a non-token gift wrap', () => {
  it('hands it to the router as a recovery message and writes nothing itself', async () => {
    const sink = { route: vi.fn().mockResolvedValue(undefined) }
    const { sync, recoveryStore, processedStore } = build([CARD], sink)
    await sync()

    expect(sink.route).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'card-1' }), { source: 'recovery' })
    expect(recoveryStore.markProcessed).not.toHaveBeenCalled()
    expect(processedStore.save).not.toHaveBeenCalled()
  })

  it('a throwing handler is reported, not marked failed, and the next message still runs', async () => {
    const sink = { route: vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined) }
    const second = { eventId: 'card-2', sender: 's', content: JSON.stringify({ type: 'contact-card' }) }
    const { sync, recoveryStore } = build([CARD, second], sink)
    const result = await sync()

    expect(sink.route).toHaveBeenCalledTimes(2)
    expect(result.errors).toEqual([expect.stringContaining('card-1')])
    expect(recoveryStore.markProcessed).not.toHaveBeenCalled()
  })
})
