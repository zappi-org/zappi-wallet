/**
 * Relation — where one Nostr identity stands with me: nothing, a pending friend
 * request in either direction, a friend, or blocked.
 *
 * Everything that changes a relation goes through `applyRelationInput`, a pure
 * function: it says what the new relation is and which messages must go out.
 * Callers persist the relation and send the messages.
 */

import { Err, Ok, type Result } from './result'

// Inlined here (not in core/constants) because the domain imports nothing but itself.
/** A message dated further ahead than this is not believed (clock skew allowance). */
export const RELATION_FUTURE_TOLERANCE_MS = 10 * 60 * 1000

export type RelationState = 'none' | 'outgoing' | 'incoming' | 'friend' | 'blocked'

export interface Relation {
  /** The other party, 64-char lowercase hex. */
  pubkey: string
  state: RelationState
  /** Counts changes to this record. When two copies are merged, the higher one wins. */
  version: number
  /** Random 16 bytes as hex. Breaks a tie between two copies at the same version. */
  changeId: string
  /**
   * ms of the last time I closed this relation (declined, cancelled, unfriended,
   * blocked, unblocked, or let a request expire). A request created before it is
   * a replay of something I already dealt with and is ignored. Asking or
   * accepting never moves it.
   */
  closedAt: number
  /** ms the request arrived. Set while `incoming`. */
  receivedAt?: number
  /** ms my request was sent. Set while `outgoing`. */
  requestedAt?: number
  /**
   * How I last answered a request that came to me, and when (ms). Kept through later changes so the
   * inbox history can show it; a record restored from a backup does not have it.
   */
  answered?: { outcome: 'accepted' | 'declined'; at: number }
  /** `backup` for a record restored from a backup, `local` for one this device changed. */
  source: 'local' | 'backup'
}

/** What I do. `expire` is the sweep that ends a request nobody answered. */
export type RelationAction =
  | 'request'
  | 'cancel'
  | 'accept'
  | 'decline'
  | 'unfriend'
  | 'block'
  | 'unblock'
  | 'expire'

/** What the other party's messages say. */
export type RelationMessage = 'request' | 'accept'

export type RelationInput =
  | { kind: 'local'; action: RelationAction }
  /**
   * `createdAt` is the message's own time in ms. A Nostr rumor's `created_at` is in
   * seconds, so the caller multiplies by 1000; times are compared by whole seconds.
   */
  | { kind: 'remote'; message: RelationMessage; createdAt: number }

/** A message that has to be sent to the other party. */
/** `send-card`: my contact card, sent once the other side's accept makes us friends. */
export type RelationEffect = 'send-request' | 'send-accept' | 'send-card'

export interface RelationTransition {
  relation: Relation
  effects: RelationEffect[]
  /** False when the input changes nothing; the relation must not be saved then. */
  changed: boolean
}

export type InvalidTransition = 'invalid-transition'

export interface TransitionContext {
  now: number
  /** Fresh random id for this change. The caller makes it, so this function stays pure. */
  changeId: string
}

export function emptyRelation(pubkey: string): Relation {
  return { pubkey, state: 'none', version: 0, changeId: '', closedAt: 0, source: 'local' }
}

/**
 * A request nobody answered. Both sides count from when it was sent, so the one who asked and
 * the one asked close it together; a request that sat on a relay for days is not given extra time.
 */
export function isRequestExpired(relation: Relation, now: number, ttlMs: number): boolean {
  const since =
    relation.state === 'outgoing'
      ? relation.requestedAt
      : relation.state === 'incoming'
        ? (relation.requestedAt ?? relation.receivedAt)
        : undefined
  return since !== undefined && now - since >= ttlMs
}

const second = (ms: number) => Math.floor(ms / 1000)

export function applyRelationInput(
  current: Relation | null,
  pubkey: string,
  input: RelationInput,
  ctx: TransitionContext,
): Result<RelationTransition, InvalidTransition> {
  const base = current ?? emptyRelation(pubkey)

  const unchanged = (effects: RelationEffect[] = []) => Ok({ relation: base, effects, changed: false })
  const move = (
    state: RelationState,
    opts: {
      closed?: boolean
      receivedAt?: number
      requestedAt?: number
      answered?: 'accepted' | 'declined'
      /** A new ask starts a new story: how an earlier one ended no longer says anything about it. */
      newAsk?: boolean
      effects?: RelationEffect[]
    } = {},
  ) => {
    const answered = opts.answered
      ? { outcome: opts.answered, at: ctx.now }
      : opts.newAsk
        ? undefined
        : base.answered
    return Ok({
      relation: {
        pubkey: base.pubkey,
        state,
        version: base.version + 1,
        changeId: ctx.changeId,
        closedAt: opts.closed ? ctx.now : base.closedAt,
        ...(opts.receivedAt !== undefined && { receivedAt: opts.receivedAt }),
        ...(opts.requestedAt !== undefined && { requestedAt: opts.requestedAt }),
        ...(answered && { answered }),
        source: 'local' as const,
      },
      effects: opts.effects ?? [],
      changed: true,
    })
  }

  if (input.kind === 'local') {
    switch (input.action) {
      case 'request':
        if (base.state === 'none') return move('outgoing', { requestedAt: ctx.now, newAsk: true, effects: ['send-request'] })
        // They already asked: asking back is accepting.
        if (base.state === 'incoming') return move('friend', { answered: 'accepted', effects: ['send-accept'] })
        // A request that got lost can be sent again; nothing else changes.
        return base.state === 'outgoing' ? unchanged(['send-request']) : Err('invalid-transition')
      case 'cancel':
        return base.state === 'outgoing' ? move('none', { closed: true }) : Err('invalid-transition')
      case 'accept':
        if (base.state === 'incoming') return move('friend', { answered: 'accepted', effects: ['send-accept'] })
        // An accept that got lost can be sent again.
        return base.state === 'friend' ? unchanged(['send-accept']) : Err('invalid-transition')
      case 'decline':
        return base.state === 'incoming' ? move('none', { closed: true, answered: 'declined' }) : Err('invalid-transition')
      case 'unfriend':
        return base.state === 'friend' ? move('none', { closed: true }) : Err('invalid-transition')
      case 'block':
        return base.state === 'blocked' ? Err('invalid-transition') : move('blocked', { closed: true })
      case 'unblock':
        return base.state === 'blocked' ? move('none', { closed: true }) : Err('invalid-transition')
      case 'expire':
        return base.state === 'outgoing' || base.state === 'incoming'
          ? move('none', { closed: true })
          : Err('invalid-transition')
    }
  }

  // Messages from the other party never fail: one that does not fit is ignored.
  if (base.state === 'blocked') return unchanged()
  // A date far in the future would get past every staleness check below.
  if (input.createdAt > ctx.now + RELATION_FUTURE_TOLERANCE_MS) return unchanged()

  if (input.message === 'request') {
    // Created before I closed this relation: a replay (after a restore), not a new ask.
    const stale = second(input.createdAt) < second(base.closedAt)
    switch (base.state) {
      case 'none':
        return stale
          ? unchanged()
          : move('incoming', { receivedAt: ctx.now, requestedAt: input.createdAt, newAsk: true })
      case 'outgoing':
        // We asked each other at the same time: that is a friendship. Their request may be
        // older than mine, so only my last close counts as the staleness line.
        return stale ? unchanged() : move('friend', { effects: ['send-accept'] })
      case 'friend':
        // They may have lost their side (a restore); answering again puts it back.
        return unchanged(['send-accept'])
      default:
        return unchanged()
    }
  }

  // An accept answers my request, so it cannot have been made before or with it.
  if (base.state === 'outgoing' && second(input.createdAt) > second(base.requestedAt ?? 0)) {
    return move('friend', { effects: ['send-card'] })
  }
  // They may have lost my card (or my send failed); sending it again is harmless, as with a request.
  if (base.state === 'friend') return unchanged(['send-card'])
  return unchanged()
}
