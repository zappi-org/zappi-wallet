import type { NostrEvent, NostrFilter, UnsignedNostrEvent } from '@/core/domain/nostr'

export interface RelayStatus {
  url: string
  connected: boolean
}

export interface NostrGateway {
  connect(relays: string[]): Promise<void>
  disconnect(): Promise<void>
  getRelayStatus(): RelayStatus[]

  publish(event: UnsignedNostrEvent): Promise<NostrEvent>
  /** Publishes an event somebody else already signed (e.g. with a key derived from the seed). */
  publishSigned(event: NostrEvent): Promise<NostrEvent>
  /** Publishes an event somebody else already signed to these relays only, leaving the relays this gateway keeps untouched. Throws when none took it. */
  publishSignedTo(event: NostrEvent, relays: string[]): Promise<void>
  queryEvents(filters: NostrFilter[]): Promise<NostrEvent[]>
  /** Asks these relays only, once, leaving the relays this gateway keeps untouched; gives up on a relay after `timeoutMs`. */
  queryEventsFrom(relays: string[], filters: NostrFilter[], timeoutMs: number): Promise<NostrEvent[]>

  subscribe(
    filters: NostrFilter[],
    handler: (event: NostrEvent) => void,
  ): () => void

  sendPrivateDirectMessage(params: DirectMessageParams): Promise<void>

  /** Send NIP-17 gift wrap and return the wrapped event */
  sendGiftWrap(params: GiftWrapParams): Promise<NostrEvent>

  /** Query and unwrap NIP-17 gift wrap events */
  fetchGiftWraps(params: FetchGiftWrapsParams): Promise<UnwrappedMessage[]>

  /**
   * Subscribe to gift wraps and deliver unwrapped messages to the handler.
   * If the handler returns a Promise, the cursor full-sync mark is deferred until those
   * handlers settle — so a crash mid-processing is redelivered in the next session window.
   */
  subscribeGiftWraps(
    params: SubscribeGiftWrapsParams,
    handler: (msg: UnwrappedMessage) => void | Promise<void>,
  ): () => void
}

export interface DirectMessageParams {
  recipientPubkey: string
  content: string
  relays: string[]
}

export interface GiftWrapParams {
  recipientPubkey: string
  content: string
  relays: string[]
  /** Rumor kind inside the gift wrap. Defaults to 14 (private direct message). */
  kind?: number
}

/**
 * Gift wrap cursor spec. The implementation computes `since` and marks EOSE via the
 * cursor store. If no store is injected (kill-switch `ks.cursor`), the spec is ignored
 * and it falls back to full replay.
 */
export interface GiftwrapCursorSpec {
  /** Account-scoped key — giftwrapCursorKey(pubkey). */
  key: string
  /** Defaults to GIFTWRAP_OVERLAP_SEC (NIP-59 2 days + 6h clock skew). */
  overlapSec?: number
  /** Reinstall (isRecoveryMode) or manual full resync — no since applied. */
  fullReplay?: boolean
  /**
   * Basis for the all-EOSE (full-sync) decision — the configured persistent relay set.
   * Using the connected snapshot would silently drop down/unconnected relays from quorum,
   * pushing their sole events outside the window and losing them. If unset, full-sync
   * marking is disabled (under-advancing = safe) and only EOSE history accumulates.
   */
  fullSyncTargets?: string[]
}

export interface FetchGiftWrapsParams {
  recipientPubkey: string
  /** Secret key of `recipientPubkey` when it is not the wallet's own identity key (a receive key made for friends). */
  recipientSecret?: string
  relays: string[]
  cursor?: GiftwrapCursorSpec
  /** Explicit window in seconds (e.g. deep-resync). Takes precedence over the cursor computation. */
  sinceSecOverride?: number
  /**
   * Upper bound (ms) for the querySync wait. Full/deep windows can't drain within the
   * default 5s, so callers pass a larger value.
   */
  maxWaitMs?: number
}

export interface SubscribeGiftWrapsParams {
  recipientPubkey: string
  /** Secret key of `recipientPubkey` when it is not the wallet's own identity key (a receive key made for friends). */
  recipientSecret?: string
  since?: number
  cursor?: GiftwrapCursorSpec
}

export interface UnwrappedMessage {
  eventId: string
  content: string
  sender: string
  /** Rumor kind of the unwrapped message — handlers use it to tell message types apart. */
  kind: number
  /** The rumor's own time in ms (the sender's clock, not authenticated by the seal). */
  createdAt: number
}
