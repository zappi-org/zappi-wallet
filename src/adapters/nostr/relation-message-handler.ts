/**
 * RelationMessageHandler — adapter layer.
 *
 * A friend request (rumor kind 14470) arrives through the incoming router and goes to the
 * relation service, which decides what it means (a new request, a mutual request, a replay).
 * The service never fails on a remote message, so the only job here is to pick the message
 * out, check who sent it and not do the same work twice.
 */

import { NOSTR_KINDS } from '@/core/constants'
import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'

const PUBKEY = /^[0-9a-f]{64}$/

export class RelationMessageHandler {
  constructor(
    private readonly relation: Pick<RelationUseCase, 'receive'>,
    private readonly processedStore: Pick<ProcessedStore, 'findById' | 'save'>,
  ) {}

  /** A friend request from a sender whose key looks like a relation key. */
  matches(msg: UnwrappedMessage): boolean {
    return msg.kind === NOSTR_KINDS.FRIEND_REQUEST && PUBKEY.test(msg.sender)
  }

  async handle(msg: UnwrappedMessage): Promise<void> {
    // Done only when recorded as success or skipped, the same line ProcessedStore.exists draws;
    // `seen` and `failed` may be taken again.
    const existing = await this.processedStore.findById(msg.eventId)
    if (existing && (existing.result === 'success' || existing.result === 'skipped')) return
    const { delivered } = await this.relation.receive(msg.sender, 'request', msg.createdAt)
    // The answer did not go out: leave it unrecorded so a replay sends it again (applying is idempotent).
    if (!delivered) return
    // shortcut: a request the domain ignored (clock more than 10 min off, inbox full) is recorded too and not
    // retried, upgrade if lost requests turn out to matter.
    await this.processedStore.save({ externalId: msg.eventId, processedAt: Date.now(), result: 'success' })
  }
}
