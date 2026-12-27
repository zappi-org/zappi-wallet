import type { UnwrappedMessage } from './nostr-gateway.port'

/** Where a message came from: the live subscription, or a recovery sync replaying old ones. */
export interface IncomingContext {
  readonly source: 'live' | 'recovery'
}

/**
 * Where every gift wrap RecoveryService fetches goes, so handlers see messages
 * fetched during recovery the same way they see live ones.
 *
 * Implementations must be idempotent: recovery re-reads the cursor window on every sync, so the
 * same message arrives repeatedly.
 */
export interface IncomingMessageSink {
  route(msg: UnwrappedMessage, ctx: IncomingContext): Promise<void>
}
