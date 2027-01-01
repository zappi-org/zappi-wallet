/**
 * NostrGatewayAdapter.queryEventsFrom — a one-shot question to relays this gateway does not keep.
 * Only the relay pool is replaced.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockQuerySync = vi.fn()
const mockClose = vi.fn()

vi.mock('nostr-tools/pool', () => ({
  SimplePool: class MockSimplePool {
    publish = vi.fn().mockReturnValue([Promise.resolve()])
    querySync = mockQuerySync
    ensureRelay = vi.fn().mockResolvedValue({})
    close = mockClose
  },
}))

import { NostrGatewayAdapter } from '@/adapters/nostr/nostr-gateway'

const event = (id: string) => ({ id, pubkey: 'p', created_at: 1, kind: 10050, tags: [], content: '', sig: 's' })

describe('NostrGatewayAdapter.queryEventsFrom', () => {
  let gateway: NostrGatewayAdapter

  beforeEach(async () => {
    vi.clearAllMocks()
    gateway = new NostrGatewayAdapter({ privateKeyHex: 'a'.repeat(64) })
    await gateway.connect(['wss://mine.test'])
    vi.clearAllMocks()
  })

  it('asks the given relays for each filter within the time given, and keeps each event once', async () => {
    mockQuerySync.mockResolvedValue([event('1'), event('1'), event('2')])

    const found = await gateway.queryEventsFrom(['wss://a.test'], [{ kinds: [10050] }, { kinds: [10002] }], 3000)

    expect(mockQuerySync).toHaveBeenCalledTimes(2)
    expect(mockQuerySync).toHaveBeenCalledWith(['wss://a.test'], { kinds: [10050] }, { maxWait: 3000 })
    expect(found.map((e) => e.id)).toEqual(['1', '2'])
  })

  it('closes the relays it opened for this, and leaves the ones the gateway keeps', async () => {
    mockQuerySync.mockResolvedValue([])

    await gateway.queryEventsFrom(['wss://a.test', 'wss://mine.test'], [{ kinds: [10050] }], 1000)

    expect(mockClose).toHaveBeenCalledExactlyOnceWith(['wss://a.test'])
  })

  it('asks nothing when given no relays', async () => {
    expect(await gateway.queryEventsFrom([], [{ kinds: [10050] }], 1000)).toEqual([])
    expect(mockQuerySync).not.toHaveBeenCalled()
  })
})
