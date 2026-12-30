/**
 * My receive key for friends: one key, the same for every friend, made from the seed and a number.
 * The card carries its public half; the incoming subscription listens on it besides my npub.
 */

import { deriveInboxKeyPair } from '@/adapters/nostr/internal/inbox-key'
import type { InboxEpochStore } from '@/core/ports/driven/inbox-epoch.store.port'

export interface InboxKey {
  publicKeyHex: string
  privateKeyHex: string
}

export interface InboxKeys {
  /** My receive key. Null while the wallet has no seed. Once made it stays the same until the app restarts. */
  current(): InboxKey | null
}

// The card and the subscription both read this, so they must name the same key for the whole run: a number that
// a restore raises mid-run is picked up at the next start, by both.
// shortcut: only the current key is listened on; when the number can be raised in the app, listen on the previous
// ones too for as long as a card naming them lives.
export function createInboxKeys(deps: { getSeed: () => Uint8Array | null; epoch: Pick<InboxEpochStore, 'get'> }): InboxKeys {
  let key: InboxKey | null = null
  return {
    current() {
      if (!key) {
        const seed = deps.getSeed()
        if (seed) key = deriveInboxKeyPair(seed, deps.epoch.get())
      }
      return key
    },
  }
}
