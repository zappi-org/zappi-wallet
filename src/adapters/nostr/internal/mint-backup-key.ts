import { deriveSeedKeyPair } from './seed-key'

/** The same separator and `d` tag Cashu.me and Macadamia use, so a seed shared with them finds the same mint list. */
export const MINT_BACKUP_DOMAIN_SEPARATOR = 'cashu-mint-backup'
export const MINT_BACKUP_IDENTIFIER = 'mint-list'

export function deriveMintBackupKeyPair(seed: Uint8Array): { privateKeyHex: string; publicKeyHex: string } {
  return deriveSeedKeyPair(seed, MINT_BACKUP_DOMAIN_SEPARATOR)
}
