import type { UnwrappedMessage } from './nostr-gateway.port'

/**
 * Where a gift wrap that RecoveryService does not recognise goes, so handlers see messages
 * fetched during recovery the same way they see live ones.
 *
 * Implementations must be idempotent: recovery re-reads the cursor window on every sync, so the
 * same message arrives repeatedly.
 */
export interface IncomingMessageSink {
  route(msg: UnwrappedMessage): Promise<void>
}
