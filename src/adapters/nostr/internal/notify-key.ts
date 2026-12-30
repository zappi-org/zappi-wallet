import { deriveSeedKeyPair } from './seed-key'

/**
 * The key a friend's push content is sealed to: sha256(seed ‖ 'zappi-notify-v1:' ‖ epoch). The service
 * worker holds this one so a locked wallet can still show what arrived; it opens notification text and
 * nothing else. The receive key (inbox) is a different key and never leaves the app, because what it opens
 * can carry a token not yet redeemed. The number is the receive key's, so both change together.
 */
export function deriveNotifyKeyPair(seed: Uint8Array, epoch: number): { privateKeyHex: string; publicKeyHex: string } {
  return deriveSeedKeyPair(seed, `zappi-notify-v1:${epoch}`)
}
