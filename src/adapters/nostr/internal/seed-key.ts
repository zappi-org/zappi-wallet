import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { derivePublicKey } from './nostr-crypto'

/** A Nostr key pair derived from the wallet seed: sha256(seed ‖ separator). A different separator gives an unrelated key. */
export function deriveSeedKeyPair(
  seed: Uint8Array,
  separator: string,
): { privateKeyHex: string; publicKeyHex: string } {
  const tag = new TextEncoder().encode(separator)
  const combined = new Uint8Array(seed.length + tag.length)
  combined.set(seed)
  combined.set(tag, seed.length)
  const privateKeyHex = bytesToHex(sha256(combined))
  return { privateKeyHex, publicKeyHex: derivePublicKey(privateKeyHex) }
}

/** A recovery phrase as people type it: extra spaces and capitals do not change which wallet it is. */
export function normalizeMnemonic(mnemonic: string): string {
  return mnemonic.trim().toLowerCase().split(/\s+/).join(' ')
}
