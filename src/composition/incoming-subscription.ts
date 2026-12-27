/**
 * Incoming gift-wrap subscription — one relay subscription, many handlers.
 *
 * The subscription used to live inside NostrIncomingWatcher, which only
 * understands ecash tokens and discards (marks skipped) everything else. Owning
 * it here lets other message kinds get their own small handler instead of
 * widening the watcher's nine dependencies.
 */

import type { NostrGateway, UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import { giftwrapCursorKey } from '@/core/domain/giftwrap-cursor'

/**
 * Handlers must be idempotent: the cursor window and relay overlap redeliver the same event, and
 * `seen` events (unrecognised) are offered again on every live replay. Recovery sync does not
 * route through here yet, so a handler added later must also be wired into it.
 */
export interface IncomingMessageHandler {
  matches(msg: UnwrappedMessage): boolean
  handle(msg: UnwrappedMessage): Promise<void>
}

export interface IncomingSubscription {
  start(recipientPubkey: string): void
  stop(): void
}

/** First matching handler wins; anything unmatched goes to `fallback` (the ecash watcher). */
export function createIncomingRouter(
  handlers: readonly IncomingMessageHandler[],
  fallback: (msg: UnwrappedMessage) => Promise<void>,
): (msg: UnwrappedMessage) => Promise<void> {
  // async: a synchronous throw from matches/handle must become a rejection the subscription catches.
  return async (msg) => {
    const handler = handlers.find((h) => h.matches(msg))
    return handler ? handler.handle(msg) : fallback(msg)
  }
}

export function createIncomingSubscription(deps: {
  gateway: Pick<NostrGateway, 'subscribeGiftWraps'>
  route: (msg: UnwrappedMessage) => Promise<void>
  /**
   * Persistent relay set used to decide all-EOSE (full-sync). A configured value, not a
   * connection snapshot — a down relay must keep holding the cursor so nothing is lost.
   */
  getPersistentRelays: () => string[]
}): IncomingSubscription {
  let unsubscribe: (() => void) | null = null

  return {
    start(recipientPubkey) {
      if (unsubscribe) return
      unsubscribe = deps.gateway.subscribeGiftWraps(
        // Cursor window — shrinks each (re)subscription's full-history replay to a
        // lastFullSync − Ω window. Ignored when the gateway has no store injected.
        {
          recipientPubkey,
          cursor: {
            key: giftwrapCursorKey(recipientPubkey),
            fullSyncTargets: deps.getPersistentRelays(),
          },
        },
        async (msg) => {
          await deps.route(msg).catch((err) => {
            console.warn('[IncomingSubscription] Failed to process giftwrap:', err)
          })
        },
      )
      console.log('[IncomingSubscription] Started')
    },
    stop() {
      if (!unsubscribe) return
      unsubscribe()
      unsubscribe = null
      console.log('[IncomingSubscription] Stopped')
    },
  }
}
