import { describe, expect, it, vi } from 'vitest'

const publish = vi.fn()
vi.mock('nostr-tools/pool', () => ({ SimplePool: class { publish = publish } }))

import { createRelayPool } from '@/adapters/nostr/internal/nostr-relay'

describe('createRelayPool publish', () => {
  it('reports a relay that could not be reached as failed, and one that took the event as done', async () => {
    publish.mockReturnValue([Promise.resolve('connection failure: Error: timed out'), Promise.resolve('')])

    const results = await Promise.allSettled(createRelayPool().publish(['wss://down.test', 'wss://up.test'], {}))

    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled'])
  })
})
