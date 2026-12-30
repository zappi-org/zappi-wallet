import { derivePublicKey, generatePrivateKeyHex } from './nostr-crypto'

export interface NotifyKeyPair {
  privateKeyHex: string
  publicKeyHex: string
}

/**
 * The key a friend's push content is sealed to. It is made on the device when I choose to see content and thrown
 * away when I stop, and it is not made from the seed: a seed alone cannot open what was sealed to it. The service
 * worker holds this one so a locked wallet can still show what arrived; it opens notification text and nothing
 * else. The receive key (inbox) is a different key and never leaves the app, because what it opens can carry a
 * token not yet redeemed.
 */
export function notifyKeyPairOf(privateKeyHex: string): NotifyKeyPair {
  return { privateKeyHex, publicKeyHex: derivePublicKey(privateKeyHex) }
}

export function newNotifyKeyPair(): NotifyKeyPair {
  return notifyKeyPairOf(generatePrivateKeyHex())
}
