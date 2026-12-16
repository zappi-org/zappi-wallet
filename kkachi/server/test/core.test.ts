import { describe, expect, test } from 'bun:test'
import { GIFT_WRAP_KIND, HTTP_AUTH_KIND, type InboxPub, type NostrEvent } from 'kkachi/protocol'
import {
  aggregate,
  checkNip98,
  consumeToken,
  jitter,
  matchInbox,
  nextNotification,
  observeFromStatus,
  observeFromTxs,
  reminderStage,
  stageFor,
  nextPage,
  pTags,
  withinMaxPTags,
  type Nip98Claim,
} from '../src/core.ts'

function ev(partial: Partial<NostrEvent> = {}): NostrEvent {
  return {
    id: 'id',
    pubkey: 'pk',
    created_at: 1,
    kind: GIFT_WRAP_KIND,
    tags: [],
    content: '',
    sig: 'sig',
    ...partial,
  }
}

describe('pure core', () => {
  test('matchInbox returns first active p tag, else null', () => {
    const A = ('a'.repeat(64)) as InboxPub
    const B = ('b'.repeat(64)) as InboxPub
    const C = ('c'.repeat(64)) as InboxPub
    const active = new Set<InboxPub>([A, B])
    const table: Array<[string[][], InboxPub | null]> = [
      [[['p', C], ['p', B]], B],
      [[['p', C]], null],
      [[['e', A]], null],
      [[], null],
    ]
    for (const [tags, expected] of table) expect(matchInbox(active, ev({ tags }))).toBe(expected)
    // local-only sanity: the p tag is the opaque inbox, not identity
    expect(pTags(ev({ tags: [['p', B]] }))).toEqual([B])
  })

  test('aggregate keeps one per target, preserves order', () => {
    expect(aggregate(['a', 'a', 'b', 'a'])).toEqual(['a', 'b'])
    expect(aggregate([])).toEqual([])
  })

  test('jitter is bounded by base +/- spread', () => {
    for (const [r, expected] of [
      [0, 45_000],
      [0.5, 60_000],
      [1, 75_000],
    ] as Array<[number, number]>) {
      expect(jitter(r, 60_000, 15_000)).toBe(expected)
    }
  })

  test('withinMaxPTags caps p tags, ignores others', () => {
    const table: Array<[string[][], number, boolean]> = [
      [[['p', 'a'], ['p', 'b']], 2, true],
      [[['p', 'a'], ['p', 'b'], ['p', 'c']], 2, false],
      [[['e', 'a'], ['p', 'b']], 1, true],
    ]
    for (const [tags, max, expected] of table) {
      expect(withinMaxPTags(ev({ tags }), max)).toBe(expected)
    }
  })

  test('nextPage decides when to stop paging', () => {
    const mk = (created: number[]) => created.map((c, i) => ev({ id: `e${i}`, created_at: c }))
    // empty / exhausted (fewer than limit)
    expect(nextPage({ batch: [], effectiveLimit: 5, since: 0, until: 100 })).toEqual({ done: true })
    expect(nextPage({ batch: mk([10, 9]), effectiveLimit: 5, since: 0, until: 100 })).toEqual({
      done: true,
    })
    // full page, oldest above since -> continue from oldest-1
    expect(nextPage({ batch: mk([50, 40]), effectiveLimit: 2, since: 0, until: 100 })).toEqual({
      done: false,
      until: 39,
    })
    // oldest === until is the legitimate next page -> continue
    expect(nextPage({ batch: mk([50, 40]), effectiveLimit: 2, since: 0, until: 40 })).toEqual({
      done: false,
      until: 39,
    })
    // reached window floor
    expect(nextPage({ batch: mk([50, 5]), effectiveLimit: 2, since: 10, until: 100 })).toEqual({
      done: true,
    })
    // no progress: relay returned events newer than `until` (ignored the cursor)
    expect(nextPage({ batch: mk([100, 100]), effectiveLimit: 2, since: 0, until: 99 })).toEqual({
      done: true,
    })
  })
})

describe('consumeToken', () => {
  const policy = { capacity: 2, refillPerSec: 1 }

  test('bursts to capacity, denies, then refills (capped)', () => {
    let b = consumeToken(undefined, policy, 0)
    expect(b.allowed).toBe(true)
    b = consumeToken(b.bucket, policy, 0)
    expect(b.allowed).toBe(true)
    b = consumeToken(b.bucket, policy, 0)
    expect(b.allowed).toBe(false)
    expect(b.bucket.tokens).toBe(0)
    expect(consumeToken(b.bucket, policy, 1000).allowed).toBe(true)
    expect(consumeToken(undefined, policy, 10_000).bucket.tokens).toBe(policy.capacity - 1)
  })
})

describe('checkNip98', () => {
  const auth = ev({
    kind: HTTP_AUTH_KIND,
    created_at: 1000,
    tags: [['u', 'https://x/p'], ['method', 'POST'], ['payload', 'abc']],
  })
  const base: Nip98Claim = { url: 'https://x/p', method: 'POST', payloadHash: 'abc' }

  test('accepts valid claim, rejects wrong url/hash/stale/kind', () => {
    const table: Array<[NostrEvent, Nip98Claim, number, boolean]> = [
      [auth, base, 1000, true],
      [auth, { ...base, url: 'https://y/p' }, 1000, false],
      [auth, { ...base, payloadHash: 'zzz' }, 1000, false],
      [auth, base, 2000, false],
      [ev({ kind: 1 }), { url: 'https://x/p', method: 'GET' }, 1, false],
    ]
    for (const [event, claim, now, ok] of table) {
      expect(checkNip98(event, claim, now).ok).toBe(ok)
    }
  })
})

describe('chain observation', () => {
  const tx = (confirmed: boolean, height?: number) => ({
    txid: 't',
    status: confirmed ? { confirmed: true, block_height: height } : { confirmed: false },
  })

  test('no transactions means nothing seen yet', () => {
    expect(observeFromTxs([], 100)).toEqual({ seen: false, confirmations: 0 })
  })

  test('an unconfirmed transaction is seen with zero confirmations', () => {
    expect(observeFromTxs([tx(false)], 100)).toEqual({ seen: true, confirmations: 0 })
  })

  test('confirmations count the funding block itself, using the earliest confirmed transaction', () => {
    // funded at 98, later spent at 100: tip 100 -> 3 confirmations for the funding
    expect(observeFromTxs([tx(true, 100), tx(true, 98)], 100)).toEqual({ seen: true, confirmations: 3 })
  })

  test('a confirmed height above the tip never yields negative confirmations', () => {
    expect(observeFromTxs([tx(true, 105)], 100)).toEqual({ seen: true, confirmations: 0 })
  })

  test('a txid status maps the same way and treats a missing transaction as unseen', () => {
    expect(observeFromStatus(undefined, 100)).toEqual({ seen: false, confirmations: 0 })
    expect(observeFromStatus({ confirmed: false }, 100)).toEqual({ seen: true, confirmations: 0 })
    expect(observeFromStatus({ confirmed: true, block_height: 100 }, 100)).toEqual({ seen: true, confirmations: 1 })
  })
})

describe('watch stages', () => {
  test('funding: mempool is pending, one confirmation is confirmed', () => {
    expect(stageFor('funding', { seen: false, confirmations: 0 })).toBeNull()
    expect(stageFor('funding', { seen: true, confirmations: 0 })).toBe('pending')
    expect(stageFor('funding', { seen: true, confirmations: 1 })).toBe('confirmed')
  })

  test('payout only notifies once confirmed', () => {
    expect(stageFor('payout', { seen: true, confirmations: 0 })).toBeNull()
    expect(stageFor('payout', { seen: true, confirmations: 2 })).toBe('confirmed')
  })
})

describe('nextNotification', () => {
  const messages = { pending: 'tok-p', confirmed: 'tok-c' }

  test('notifies a stage once and never again', () => {
    expect(nextNotification({ messages }, 'pending')).toEqual({ stage: 'pending', message: 'tok-p', final: false })
    expect(nextNotification({ messages, lastStage: 'pending' }, 'pending')).toBeNull()
  })

  test('confirmed is final and follows pending', () => {
    expect(nextNotification({ messages, lastStage: 'pending' }, 'confirmed')).toEqual({
      stage: 'confirmed',
      message: 'tok-c',
      final: true,
    })
  })

  test('skipping straight to confirmed does not send a late pending', () => {
    expect(nextNotification({ messages }, 'confirmed')).toEqual({ stage: 'confirmed', message: 'tok-c', final: true })
  })

  test('a stage never goes backwards (reorg or flaky API)', () => {
    expect(nextNotification({ messages, lastStage: 'confirmed' }, 'pending')).toBeNull()
  })

  test('a stage without a registered message stays silent but a final one still ends the watch', () => {
    expect(nextNotification({ messages: { confirmed: 'tok-c' } }, 'pending')).toBeNull()
    expect(nextNotification({ messages: { pending: 'tok-p' } }, 'confirmed')).toEqual({
      stage: 'confirmed',
      message: undefined,
      final: true,
    })
  })

  test('no observation means no notification', () => {
    expect(nextNotification({ messages }, null)).toBeNull()
  })
})

describe('reminders', () => {
  test('a reminder is due from its notifyAt on and not before', () => {
    expect(reminderStage(1000, 999)).toBeNull()
    expect(reminderStage(1000, 1000)).toBe('due')
    expect(reminderStage(1000, 5000)).toBe('due')
  })

  test('due is final and notified once', () => {
    const watch = { messages: { due: 'tok' } }
    expect(nextNotification(watch, 'due')).toEqual({ stage: 'due', message: 'tok', final: true })
    expect(nextNotification({ ...watch, lastStage: 'due' }, 'due')).toBeNull()
  })
})
