/**
 * My receive key for friends: one key, the same for every friend, made from the seed and a number.
 * The card carries its public half; the incoming subscription listens on it besides my npub.
 *
 * When a friend ends, the number goes up: the friend still holds the card with the old key, so a new one
 * is made and told to the friends that remain. The old keys stay listened on, except for the people I blocked.
 */

import { deriveInboxKeyPair } from '@/adapters/nostr/internal/inbox-key'
import { deriveNotifyKeyPair } from '@/adapters/nostr/internal/notify-key'
import type { EventBus } from '@/core/events/event-bus'
import type { InboxEpochStore } from '@/core/ports/driven/inbox-epoch.store.port'
import type { IncomingSubscription } from './incoming-subscription'

export interface InboxKey {
  publicKeyHex: string
  privateKeyHex: string
}

export interface InboxKeys {
  /** My receive key. Null while the wallet has no seed. Once made it stays the same until `rotate` or a restart. */
  current(): InboxKey | null
  /** Like `current`, for a card that is about to name the key. */
  expose(): InboxKey | null
  /** The keys I used before, newest first. A friend that has not yet heard of the new key still writes to one. */
  retired(): InboxKey[]
  /** The key friends seal push text to. It changes with the receive key and opens notification text only. */
  notifyCurrent(): InboxKey | null
  /** The notify keys before it that a friend's card may still name, newest first. */
  notifyRetired(): InboxKey[]
  /**
   * Replaces the current key with the next one. Does nothing, and says false, when no card has named the
   * current key yet: whoever I ended since then holds an older key, which is already replaced.
   */
  rotate(): boolean
}

/**
 * How many earlier notify keys the service worker also tries, besides the one this run started with: each
 * one multiplies the work of opening a push, and a push older than a day is refused anyway.
 */
export const MAX_RETIRED_NOTIFY_KEYS = 1

/**
 * How many earlier keys are still listened on, besides the one this run started with.
 * shortcut: a friend whose card is older than this many rotations writes to a key nobody listens on; listen
 * for as long as a card lives instead of by count if that ever happens.
 */
export const MAX_RETIRED_INBOX_KEYS = 4

// The card and the subscription both read this, so they must name the same key for the whole run: a number that
// a restore raises mid-run is picked up at the next start, by both.
export function createInboxKeys(deps: { getSeed: () => Uint8Array | null; epoch: InboxEpochStore }): InboxKeys {
  let epoch: number | null = null
  // The number this run began with: friends hold cards naming it even when a restore later jumps the number.
  let first = 0
  // Starts true: a card from an earlier run may already name the key the store holds.
  let exposed = true
  const at = (n: number): InboxKey | null => {
    const seed = deps.getSeed()
    return seed ? deriveInboxKeyPair(seed, n) : null
  }
  const notifyAt = (n: number): InboxKey | null => {
    const seed = deps.getSeed()
    return seed ? deriveNotifyKeyPair(seed, n) : null
  }
  const begin = (): number => {
    if (epoch === null) epoch = first = deps.epoch.get()
    return epoch
  }
  return {
    current() {
      if (epoch === null && !deps.getSeed()) return null
      return at(begin())
    },
    expose() {
      const key = this.current()
      if (key) exposed = true
      return key
    },
    retired() {
      if (epoch === null && !deps.getSeed()) return []
      const now = begin()
      const numbers = new Set<number>()
      for (let n = now - 1; n >= Math.max(0, now - MAX_RETIRED_INBOX_KEYS); n--) numbers.add(n)
      if (first < now) numbers.add(first)
      return [...numbers].sort((a, b) => b - a).flatMap((n) => at(n) ?? [])
    },
    notifyCurrent() {
      if (epoch === null && !deps.getSeed()) return null
      return notifyAt(begin())
    },
    notifyRetired() {
      if (epoch === null && !deps.getSeed()) return []
      const now = begin()
      const numbers = new Set<number>()
      for (let n = now - 1; n >= Math.max(0, now - MAX_RETIRED_NOTIFY_KEYS); n--) numbers.add(n)
      if (first < now) numbers.add(first)
      return [...numbers].sort((a, b) => b - a).flatMap((n) => notifyAt(n) ?? [])
    },
    rotate() {
      if (!exposed) return false
      // Never lower than what the store holds: a restore may have raised it since this run began.
      epoch = Math.max(begin(), deps.epoch.get()) + 1
      deps.epoch.set(epoch)
      exposed = false
      return true
    },
  }
}

/**
 * Replaces my receive key when a friend ends, and opens the subscriptions again so the new key is the one listened on.
 * The card follows: the card refresher is told by the same event. Returns how to stop.
 */
export function rotateOnFriendEnded(deps: {
  eventBus: Pick<EventBus, 'on'>
  inboxKeys: Pick<InboxKeys, 'rotate'>
  incomingSubscription: Pick<IncomingSubscription, 'refresh'>
}): () => void {
  return deps.eventBus.on('relation:friend-ended', () => {
    // Whatever goes wrong here must not undo the block or removal that was just saved.
    try {
      if (deps.inboxKeys.rotate()) deps.incomingSubscription.refresh()
    } catch (error) {
      console.warn('[InboxKeys] could not replace the receive key:', error instanceof Error ? error.message : 'unknown')
    }
  })
}
