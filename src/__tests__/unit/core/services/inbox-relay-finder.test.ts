import { afterEach, describe, expect, it, vi } from 'vitest'
import { findInboxRelays } from '@/core/services/inbox-relay-finder'
import type { NostrEvent } from '@/core/domain/nostr'

const PK = 'a'.repeat(64)
const ev = (kind: number, tags: string[][], created_at = 1): NostrEvent =>
  ({ id: `${kind}-${created_at}-${tags.length}`, pubkey: PK, created_at, kind, tags, content: '', sig: '' }) as NostrEvent
const dm = (...urls: string[]) => ev(10050, urls.map((u) => ['relay', u]))

function gateway(opts: { mine?: NostrEvent[]; from?: (relays: string[], kinds: number[]) => NostrEvent[] }) {
  return {
    queryEvents: vi.fn().mockResolvedValue(opts.mine ?? []),
    queryEventsFrom: vi.fn(async (relays: string[], filters: { kinds: number[] }[]) => opts.from?.(relays, filters[0].kinds) ?? []),
  }
}

describe('findInboxRelays', () => {
  it('uses their 10050 from my relays and never asks the discovery relays', async () => {
    const g = gateway({ mine: [dm('wss://a.test')] })
    expect(await findInboxRelays(g, PK)).toEqual(['wss://a.test'])
    expect(g.queryEventsFrom).not.toHaveBeenCalled()
  })

  it('asks the relays an nprofile named before my own', async () => {
    const g = gateway({ mine: [dm('wss://mine.test')], from: (relays) => (relays[0] === 'wss://hint.test' ? [dm('wss://hinted.test')] : []) })
    expect(await findInboxRelays(g, PK, { hints: ['wss://hint.test'] })).toEqual(['wss://hinted.test'])
    expect(g.queryEvents).not.toHaveBeenCalled()
  })

  it('falls to my relays when the hinted ones have nothing, and drops a hint that is not wss', async () => {
    const g = gateway({ mine: [dm('wss://mine.test')] })
    expect(await findInboxRelays(g, PK, { hints: ['wss://hint.test', 'ws://plain.test'] })).toEqual(['wss://mine.test'])
    expect(g.queryEventsFrom).toHaveBeenCalledWith(['wss://hint.test'], expect.anything(), expect.any(Number))
  })

  it('takes the 10050 the discovery relay holds', async () => {
    const g = gateway({ from: () => [dm('wss://found.test')] })
    expect(await findInboxRelays(g, PK)).toEqual(['wss://found.test'])
  })

  it('reads their 10002, then asks their write relays for the 10050', async () => {
    const list = ev(10002, [['r', 'wss://w.test'], ['r', 'wss://read.test', 'read'], ['r', 'wss://w2.test', 'write']])
    const g = gateway({
      from: (relays, kinds) => (kinds.includes(10002) ? [list] : relays.includes('wss://w.test') ? [dm('wss://inbox.test')] : []),
    })
    expect(await findInboxRelays(g, PK, { theirRelays: true })).toEqual(['wss://inbox.test'])
    expect(g.queryEventsFrom).toHaveBeenLastCalledWith(['wss://w.test', 'wss://w2.test'], expect.anything(), expect.any(Number))
  })

  it('does not follow their 10002 to relays they chose unless allowed', async () => {
    const g = gateway({ from: (_relays, kinds) => (kinds.includes(10002) ? [ev(10002, [['r', 'wss://w.test']])] : []) })
    expect(await findInboxRelays(g, PK)).toEqual([])
    expect(g.queryEventsFrom).toHaveBeenCalledTimes(1)
  })

  it('keeps the newest list, drops bad and repeated relays, and caps at ten', async () => {
    const many = Array.from({ length: 14 }, (_, i) => `wss://r${i}.test`)
    const g = gateway({ mine: [dm('wss://old.test'), ev(10050, [['relay', 'ws://bad.test'], ['relay', 'wss://r0.test/'], ...many.map((u) => ['relay', u])], 9)] })
    const found = await findInboxRelays(g, PK)
    expect(found).toHaveLength(10)
    expect(found[0]).toBe('wss://r0.test')
    expect(found).not.toContain('wss://old.test')
    expect(found).not.toContain('ws://bad.test')
  })

  it('returns nothing when no step finds a list, and when a step throws', async () => {
    const g = gateway({})
    expect(await findInboxRelays(g, PK)).toEqual([])
    g.queryEvents.mockRejectedValue(new Error('down'))
    g.queryEventsFrom.mockRejectedValue(new Error('down'))
    expect(await findInboxRelays(g, PK, { hints: ['wss://hint.test'] })).toEqual([])
  })

  it('drops local and address-literal relays a stranger lists, and repeats that differ only in case', async () => {
    const g = gateway({
      mine: [dm('wss://localhost', 'wss://127.0.0.1', 'wss://[::1]', 'wss://router', 'wss://x.local', 'wss://localhost.', 'wss://x.local.', 'wss://user:pw@a.test', 'wss://Good.test', 'wss://good.test/')],
    })
    expect(await findInboxRelays(g, PK)).toEqual(['wss://Good.test'])
    expect(await findInboxRelays(g, PK, { hints: ['wss://localhost', 'wss://192.168.0.1'] })).toEqual(['wss://Good.test'])
    expect(g.queryEventsFrom).not.toHaveBeenCalled()
  })

  describe('time limits', () => {
    afterEach(() => vi.useRealTimers())
    const hang = () => new Promise<never>(() => {})

    it('still asks my relays when the hinted ones never answer', async () => {
      vi.useFakeTimers()
      const g = gateway({ mine: [dm('wss://mine.test')] })
      g.queryEventsFrom.mockImplementation(hang)
      const found = findInboxRelays(g, PK, { hints: ['wss://hint.test'] })
      await vi.advanceTimersByTimeAsync(4000)
      expect(await found).toEqual(['wss://mine.test'])
    })

    it('gives up on a step that never answers after four seconds, and on the whole search after ten', async () => {
      vi.useFakeTimers()
      const g = gateway({})
      g.queryEvents.mockImplementation(hang)
      g.queryEventsFrom.mockImplementation(hang)
      let done = false
      const found = findInboxRelays(g, PK, { hints: ['wss://hint.test'] }).then((r) => { done = true; return r })
      await vi.advanceTimersByTimeAsync(3999)
      expect(g.queryEvents).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(g.queryEvents).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(4000)
      expect(g.queryEventsFrom).toHaveBeenCalledTimes(2)
      expect(done).toBe(false)
      await vi.advanceTimersByTimeAsync(2000)
      expect(await found).toEqual([])
    })
  })
})
