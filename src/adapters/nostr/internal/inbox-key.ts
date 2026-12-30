import { deriveSeedKeyPair } from './seed-key'

/**
 * The key friends send to instead of my npub: sha256(seed ‖ 'zappi-inbox-v1:' ‖ epoch). The same seed
 * and number give the same key, so a restored wallet listens on the key its friends were told; a
 * different number gives an unrelated key. Unrelated to the Nostr identity and to the backup keys.
 */
export function deriveInboxKeyPair(seed: Uint8Array, epoch: number): { privateKeyHex: string; publicKeyHex: string } {
  return deriveSeedKeyPair(seed, `zappi-inbox-v1:${epoch}`)
}
