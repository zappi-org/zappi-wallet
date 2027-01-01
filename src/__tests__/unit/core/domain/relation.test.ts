/**
 * Relation transitions — the whole state × input table, plus the replay guards.
 */
import { describe, it, expect } from 'vitest'
import {
  applyRelationInput,
  emptyRelation,
  isRequestExpired,
  RELATION_FUTURE_TOLERANCE_MS,
  type Relation,
  type RelationAction,
  type RelationEffect,
  type RelationMessage,
  type RelationState,
} from '@/core/domain/relation'

const PUB = 'a'.repeat(64)
const NOW = 100_000_000
const CTX = { now: NOW, changeId: 'c'.repeat(32) }
const TTL = 1000

function rel(state: RelationState, extra: Partial<Relation> = {}): Relation {
  return { ...emptyRelation(PUB), state, version: 3, changeId: 'old', closedAt: 5_000, ...extra }
}

function local(current: Relation | null, action: RelationAction) {
  return applyRelationInput(current, PUB, { kind: 'local', action }, CTX)
}
function remote(current: Relation | null, message: RelationMessage, createdAt = NOW) {
  return applyRelationInput(current, PUB, { kind: 'remote', message, createdAt }, CTX)
}
/** The transition behind a result that must be ok. */
function value(result: ReturnType<typeof local>) {
  if (!result.ok) throw new Error(`expected ok, got ${result.error}`)
  return result.value
}

describe('local actions', () => {
  const cases: [RelationState | null, RelationAction, RelationState, RelationEffect[]][] = [
    [null, 'request', 'outgoing', ['send-request']],
    ['none', 'request', 'outgoing', ['send-request']],
    ['incoming', 'request', 'friend', ['send-accept']],
    [null, 'block', 'blocked', []],
    ['none', 'block', 'blocked', []],
    ['outgoing', 'cancel', 'none', []],
    ['outgoing', 'block', 'blocked', []],
    ['outgoing', 'expire', 'none', []],
    ['incoming', 'expire', 'none', []],
    ['incoming', 'accept', 'friend', ['send-accept']],
    ['incoming', 'decline', 'none', []],
    ['incoming', 'block', 'blocked', []],
    ['friend', 'unfriend', 'none', []],
    ['friend', 'block', 'blocked', []],
    ['blocked', 'unblock', 'none', []],
  ]

  it.each(cases)('%s + %s → %s', (from, action, to, effects) => {
    const v = value(local(from ? rel(from) : null, action))

    expect(v.relation.state).toBe(to)
    expect(v.effects).toEqual(effects)
    expect(v.changed).toBe(true)
  })

  const invalid: [RelationState | null, RelationAction][] = [
    [null, 'accept'], ['none', 'accept'], ['none', 'cancel'], ['none', 'decline'], ['none', 'unfriend'],
    ['none', 'unblock'], ['none', 'expire'], ['outgoing', 'accept'], ['outgoing', 'decline'],
    ['outgoing', 'unfriend'], ['outgoing', 'unblock'], ['incoming', 'cancel'], ['incoming', 'unfriend'],
    ['friend', 'request'], ['friend', 'cancel'], ['friend', 'decline'],
    ['friend', 'unblock'], ['friend', 'expire'], ['blocked', 'request'], ['blocked', 'cancel'],
    ['blocked', 'accept'], ['blocked', 'block'], ['blocked', 'expire'],
  ]

  it.each(invalid)('%s + %s does not fit', (from, action) => {
    expect(local(from ? rel(from) : null, action)).toEqual({ ok: false, error: 'invalid-transition' })
  })

  it('stamps the change: next version, fresh id, local source', () => {
    const v = value(local(rel('incoming', { receivedAt: 7, source: 'backup' }), 'accept'))

    expect(v.relation).toMatchObject({ version: 4, changeId: CTX.changeId, source: 'local' })
    expect(v.relation.receivedAt).toBeUndefined()
  })

  it('starts counting from 1 for a party never seen before', () => {
    expect(value(local(null, 'request')).relation.version).toBe(1)
  })

  it('moves the close line only when a relation is closed', () => {
    expect(value(local(rel('incoming'), 'decline')).relation.closedAt).toBe(NOW)
    expect(value(local(rel('friend'), 'unfriend')).relation.closedAt).toBe(NOW)
    expect(value(local(rel('none'), 'request')).relation.closedAt).toBe(5_000)
    expect(value(local(rel('incoming'), 'accept')).relation.closedAt).toBe(5_000)
  })

  it('remembers how a request that came to me was answered, and when', () => {
    expect(value(local(rel('incoming'), 'accept')).relation.answered).toEqual({ outcome: 'accepted', at: NOW })
    expect(value(local(rel('incoming'), 'request')).relation.answered).toEqual({ outcome: 'accepted', at: NOW })
    expect(value(local(rel('incoming'), 'decline')).relation.answered).toEqual({ outcome: 'declined', at: NOW })
  })

  it('keeps that answer through later changes, and does not invent one for what is not an answer', () => {
    const answered = { outcome: 'accepted' as const, at: 7 }
    expect(value(local(rel('friend', { answered }), 'unfriend')).relation.answered).toEqual(answered)
    expect(value(local(rel('friend', { answered }), 'block')).relation.answered).toEqual(answered)
    expect(value(local(rel('outgoing'), 'cancel')).relation.answered).toBeUndefined()
    expect(value(local(rel('incoming'), 'expire')).relation.answered).toBeUndefined()
    expect(value(remote(rel('outgoing', { requestedAt: 1_000 }), 'request')).relation.answered).toBeUndefined()
  })

  it('forgets an old answer when a new ask begins, from either side', () => {
    const answered = { outcome: 'declined' as const, at: 7 }
    expect(value(local(rel('none', { answered }), 'request')).relation.answered).toBeUndefined()
    expect(
      value(remote(rel('none', { answered, closedAt: 1_000 }), 'request', NOW)).relation.answered,
    ).toBeUndefined()
  })

  it('keeps the answer when the same request is only heard again', () => {
    const answered = { outcome: 'accepted' as const, at: 7 }
    expect(value(remote(rel('friend', { answered }), 'request')).relation.answered).toEqual(answered)
  })

  it('records when the request was sent', () => {
    expect(value(local(null, 'request')).relation.requestedAt).toBe(NOW)
  })

  it('sends a lost request again without changing anything', () => {
    const v = value(local(rel('outgoing', { requestedAt: 5 }), 'request'))

    expect(v).toMatchObject({ changed: false, effects: ['send-request'] })
    expect(v.relation.version).toBe(3)
  })

  it('sends a lost accept again without changing anything', () => {
    const v = value(local(rel('friend'), 'accept'))

    expect(v).toMatchObject({ changed: false, effects: ['send-accept'] })
    expect(v.relation.version).toBe(3)
  })
})

describe('messages from the other party', () => {
  it('a request from nobody becomes a waiting request', () => {
    const v = value(remote(null, 'request'))

    expect(v.relation).toMatchObject({ state: 'incoming', receivedAt: NOW, requestedAt: NOW, closedAt: 0, version: 1 })
    expect(v.changed).toBe(true)
  })

  it('a request while mine is out is a friendship, and I answer it', () => {
    // theirs may be older than my request: that is not a replay
    const v = value(remote(rel('outgoing', { closedAt: 0, requestedAt: NOW }), 'request', NOW - 10_000))

    expect(v.relation.state).toBe('friend')
    expect(v.effects).toEqual(['send-accept'])
  })

  it('an accept from a friend changes nothing but my card is sent again', () => {
    expect(value(remote(rel('friend'), 'accept'))).toMatchObject({ changed: false, effects: ['send-card'] })
  })

  it('a request from a friend changes nothing but is answered again', () => {
    expect(value(remote(rel('friend'), 'request'))).toMatchObject({ changed: false, effects: ['send-accept'] })
  })

  it.each<[RelationState, RelationMessage]>([
    ['incoming', 'request'],
    ['incoming', 'accept'],
    ['none', 'accept'],
    ['blocked', 'request'],
    ['blocked', 'accept'],
  ])('%s + their %s is ignored', (state, message) => {
    expect(value(remote(rel(state), message))).toMatchObject({ changed: false, effects: [] })
  })

  describe('an accept', () => {
    const sent = rel('outgoing', { requestedAt: 50_000_000 })

    it('answers my request when it was made after it', () => {
      const v = value(remote(sent, 'accept', 50_005_000))

      expect(v.relation.state).toBe('friend')
      expect(v.effects).toEqual(['send-card'])
    })

    it.each([[40_000_000, 'before'], [50_000_000, 'at the same time as'], [50_000_999, 'in the same second as']])(
      'is ignored when made %s',
      (createdAt) => {
        expect(value(remote(sent, 'accept', createdAt))).toMatchObject({ changed: false, effects: [] })
      },
    )

    it('cannot bring back a friendship that ended: an old accept replayed after I asked again', () => {
      // asked at t=50s, accepted at t=60s, unfriended, asked again at t=90s, the t=60s accept comes back
      const askedAgain = rel('outgoing', { requestedAt: 90_000_000, closedAt: 80_000_000 })

      expect(value(remote(askedAgain, 'accept', 60_000_000))).toMatchObject({
        changed: false,
        effects: [],
        relation: { state: 'outgoing' },
      })
    })
  })

  describe('a request after I closed the relation', () => {
    it('is ignored when made in an earlier second than the close', () => {
      const declined = rel('none', { closedAt: 5_700 })

      expect(value(remote(declined, 'request', 4_999)).changed).toBe(false)
    })

    it('is taken when made in the same second or later', () => {
      const declined = rel('none', { closedAt: 5_700 })

      expect(value(remote(declined, 'request', 5_000)).relation.state).toBe('incoming')
      expect(value(remote(declined, 'request', 6_000)).relation.state).toBe('incoming')
    })

    it('cannot come back through my own new request: an old request replayed while mine is out', () => {
      // theirs t=10s, I declined at t=20s, I asked at t=50s, theirs from t=10s comes back
      const askedAfterDecline = rel('outgoing', { closedAt: 20_000, requestedAt: 50_000 })

      expect(value(remote(askedAfterDecline, 'request', 10_000)).relation.state).toBe('outgoing')
    })

    it('still joins a request made after the decline but before mine', () => {
      const askedAfterDecline = rel('outgoing', { closedAt: 20_000, requestedAt: 50_000 })

      expect(value(remote(askedAfterDecline, 'request', 30_000)).relation.state).toBe('friend')
    })
  })

  it('does not believe a date too far ahead, so it cannot get past the checks', () => {
    expect(value(remote(null, 'request', NOW + RELATION_FUTURE_TOLERANCE_MS + 1)).changed).toBe(false)
    expect(value(remote(null, 'request', NOW + RELATION_FUTURE_TOLERANCE_MS)).relation.state).toBe('incoming')
  })
})

describe('isRequestExpired', () => {
  it('is true only for a request older than the limit, counted from when it was sent', () => {
    const sent = rel('outgoing', { requestedAt: 1000 })

    expect(isRequestExpired(sent, 1000 + TTL - 1, TTL)).toBe(false)
    expect(isRequestExpired(sent, 1000 + TTL, TTL)).toBe(true)
    expect(isRequestExpired(rel('friend', { requestedAt: 1 }), 1e15, TTL)).toBe(false)
  })

  it('counts a request I received from when it was sent, not from when it arrived', () => {
    const received = rel('incoming', { requestedAt: 1000, receivedAt: 900_000 })

    expect(isRequestExpired(received, 1000 + TTL - 1, TTL)).toBe(false)
    expect(isRequestExpired(received, 1000 + TTL, TTL)).toBe(true)
  })

  it('falls back to the arrival time for a received request that has no send time', () => {
    const received = rel('incoming', { receivedAt: 1000 })

    expect(isRequestExpired(received, 1000 + TTL - 1, TTL)).toBe(false)
    expect(isRequestExpired(received, 1000 + TTL, TTL)).toBe(true)
  })

  it('is false for a state with no waiting request, and when the start time is unknown', () => {
    expect(isRequestExpired(rel('none', { receivedAt: 1, requestedAt: 1 }), 1e15, TTL)).toBe(false)
    expect(isRequestExpired(rel('incoming'), 1e15, TTL)).toBe(false)
  })
})
