/**
 * RelationService — RelationUseCase implementation.
 *
 * The decisions come from `applyRelationInput`; this class loads and saves each change
 * atomically through the repository, then sends the messages the change calls for.
 * Messages go out after the save, so a slow relay never holds up the next change.
 */

import { RELATION } from '@/core/constants'
import {
  applyRelationInput,
  emptyRelation,
  isRequestExpired,
  type InvalidTransition,
  type Relation,
  type RelationAction,
  type RelationEffect,
  type RelationInput,
  type RelationMessage,
  type RelationTransition,
} from '@/core/domain/relation'
import { Err, Ok, type Result } from '@/core/domain/result'
import { randomChangeId } from './change-id'
import { NoRelaysError } from '@/core/errors'
import type { EventBus } from '@/core/events/event-bus'
import type { FriendCardRepository } from '@/core/ports/driven/friend-card.repository.port'
import type { RelationRepository } from '@/core/ports/driven/relation.repository.port'
import type { RelationMessenger } from '@/core/ports/driven/relation-messenger.port'
import type { RelationApplied, RelationUseCase } from '@/core/ports/driving/relation.usecase'

export interface RelationServiceOptions {
  now?: () => number
  newChangeId?: () => string
  /** Told when a relation changed, so the account backup can save it. */
  eventBus?: Pick<EventBus, 'emit'>
  /** Cleared when a friendship ends, so an old friend's payment details do not stay. */
  cards?: Pick<FriendCardRepository, 'get' | 'delete'>
}

export class RelationService implements RelationUseCase {
  private readonly now: () => number
  private readonly newChangeId: () => string
  private readonly eventBus?: Pick<EventBus, 'emit'>
  private readonly cards?: Pick<FriendCardRepository, 'get' | 'delete'>
  /** Friends asked since the app started, so one that stays silent is not asked again at every save. */
  private readonly asked = new Set<string>()

  constructor(
    private readonly repo: RelationRepository,
    private readonly messenger: RelationMessenger,
    options: RelationServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.newChangeId = options.newChangeId ?? randomChangeId
    this.eventBus = options.eventBus
    this.cards = options.cards
  }

  get(pubkey: string): Promise<Relation | null> {
    return this.repo.get(pubkey)
  }

  list(): Promise<Relation[]> {
    return this.repo.list()
  }

  async listIncoming(): Promise<Relation[]> {
    const incoming = await this.repo.listByState('incoming')
    return incoming.sort((a, b) => (a.receivedAt ?? 0) - (b.receivedAt ?? 0))
  }

  act(
    pubkey: string,
    action: Exclude<RelationAction, 'expire'>,
    hints?: string[],
  ): Promise<Result<RelationApplied, InvalidTransition>> {
    return this.apply(pubkey, { kind: 'local', action }, hints)
  }

  async receive(pubkey: string, message: RelationMessage, createdAt: number): Promise<RelationApplied> {
    if (message === 'request' && (await this.inboxIsFull())) {
      // Keep what is already waiting; a request from someone with no history is not stored.
      const current = await this.repo.get(pubkey)
      if (!current || current.state === 'none') {
        return { relation: current ?? emptyRelation(pubkey), delivered: true }
      }
    }
    const result = await this.apply(pubkey, { kind: 'remote', message, createdAt })
    // A message never fails to apply, so there is always a value here.
    return (result as { ok: true; value: RelationApplied }).value
  }

  async expireStaleRequests(): Promise<number> {
    const now = this.now()
    let ended = 0
    const waiting = [...(await this.repo.listByState('outgoing')), ...(await this.repo.listByState('incoming'))]
    for (const relation of waiting) {
      if (!isRequestExpired(relation, now, RELATION.REQUEST_TTL_MS)) continue
      const ctx = { now, changeId: this.newChangeId() }
      // Checked again inside the transaction: the request may have been answered meanwhile.
      const done = await this.repo.update(relation.pubkey, (current) => {
        if (!current || !isRequestExpired(current, now, RELATION.REQUEST_TTL_MS)) return { result: false }
        const result = applyRelationInput(current, relation.pubkey, { kind: 'local', action: 'expire' }, ctx)
        return result.ok ? { save: result.value.relation, result: true } : { result: false }
      })
      if (done) ended++
    }
    if (ended > 0) this.announce()
    return ended
  }

  async requestMissingCards(): Promise<number> {
    if (!this.cards) return 0
    let sent = 0
    for (const friend of await this.repo.listByState('friend')) {
      if (this.asked.has(friend.pubkey) || (await this.cards.get(friend.pubkey))) continue
      // Marked before sending: two saves close together must not ask the same friend twice.
      this.asked.add(friend.pubkey)
      try {
        await this.messenger.requestCard(friend.pubkey)
        sent++
      } catch {
        this.asked.delete(friend.pubkey) // so the next save tries again
      }
    }
    return sent
  }

  async sendCardToFriends(only?: string[]): Promise<{ sent: number; missed: string[] }> {
    let sent = 0
    const missed: string[] = []
    for (const friend of await this.repo.listByState('friend')) {
      if (only && !only.includes(friend.pubkey)) continue
      try {
        await this.messenger.sendCard(friend.pubkey)
        sent++
      } catch {
        missed.push(friend.pubkey)
      }
    }
    return { sent, missed }
  }

  private announce(): void {
    this.eventBus?.emit({ type: 'relations:changed', payload: {} })
  }

  /**
   * A card that stays is old data, not a reason to fail the change that ended the friendship.
   * shortcut: only a change made here forgets the card; one that arrives through a backup merge leaves it, clear it there when that matters.
   */
  private async forgetCard(pubkey: string): Promise<void> {
    try {
      await this.cards?.delete(pubkey)
    } catch (error) {
      console.warn('[Relation] could not forget the friend card:', error instanceof Error ? error.message : 'unknown')
    }
  }

  private async inboxIsFull(): Promise<boolean> {
    return (await this.repo.listByState('incoming')).length >= RELATION.INBOX_LIMIT
  }

  private async apply(pubkey: string, input: RelationInput, hints?: string[]): Promise<Result<RelationApplied, InvalidTransition>> {
    const ctx = { now: this.now(), changeId: this.newChangeId() }
    let before: Relation | null = null
    const outcome: Result<RelationTransition, InvalidTransition> = await this.repo.update(pubkey, (current) => {
      before = current
      const result = applyRelationInput(current, pubkey, input, ctx)
      return { save: result.ok && result.value.changed ? result.value.relation : undefined, result }
    })
    if (!outcome.ok) return Err(outcome.error)

    const { relation, effects } = outcome.value
    if (outcome.value.changed) {
      // `before` is set inside the transaction above; TypeScript cannot see the assignment.
      const friendEnded = (before as Relation | null)?.state === 'friend' && relation.state !== 'friend'
      // Told before the announcement, so my receive key is already replaced when the backup is scheduled.
      if (friendEnded) this.eventBus?.emit({ type: 'relation:friend-ended', payload: { pubkey } })
      this.announce()
      if (friendEnded) await this.forgetCard(pubkey)
    }
    return Ok({ relation, ...(await this.send(pubkey, effects, hints)) })
  }

  private async send(
    pubkey: string,
    effects: RelationEffect[],
    hints?: string[],
  ): Promise<Pick<RelationApplied, 'delivered' | 'failure'>> {
    try {
      for (const effect of effects) {
        switch (effect) {
          case 'send-request':
            await this.messenger.sendRequest(pubkey, hints)
            break
          case 'send-accept':
            await this.messenger.sendAccept(pubkey)
            break
          case 'send-card':
            await this.messenger.sendCard(pubkey)
            break
          default: {
            // A new effect without a branch here is a compile error, not a wrong message.
            const unhandled: never = effect
            throw new Error(`unhandled relation effect: ${unhandled as string}`)
          }
        }
      }
      return { delivered: true }
    } catch (error) {
      return error instanceof NoRelaysError ? { delivered: false, failure: 'no-relays' } : { delivered: false }
    }
  }
}
