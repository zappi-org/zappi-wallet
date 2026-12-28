/**
 * NostrMintBackupStore — my mint list, encrypted to a key derived from the seed, in the format
 * Cashu.me and Macadamia use (kind 30078, d=mint-list, NIP-44 to itself). A wallet restored from
 * the same seed, here or there, reads it back with the same key. Only the seed holder can read it.
 *
 * shortcut: it replaces the whole list. A wallet that shares this seed with Cashu.me and adds a mint
 * there loses it here at the next save; merging means reading the old copy first, which would also
 * stop a deleted mint from leaving the backup. Revisit if shared seeds turn out to be common.
 */

import { NOSTR_KINDS } from '@/core/constants'
import { mintUrlKey, normalizeMintUrl } from '@/core/domain/mint-url'
import type { NostrEvent } from '@/core/domain/nostr'
import { Err, Ok, type Result } from '@/core/domain/result'
import type { MintBackupError, MintBackupStore } from '@/core/ports/driven/mint-backup-store.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import { deriveMintBackupKeyPair, MINT_BACKUP_IDENTIFIER } from './internal/mint-backup-key'
import { encrypt, getConversationKey, signEvent, verifyEventSignature } from './internal/nostr-crypto'

export interface NostrMintBackupStoreOptions {
  /** The wallet seed, or null while locked. */
  getSeed: () => Uint8Array | null
  now?: () => number
}

export class NostrMintBackupStore implements MintBackupStore {
  private readonly now: () => number

  constructor(
    private readonly gateway: Pick<NostrGateway, 'publishSigned' | 'queryEvents'>,
    private readonly options: NostrMintBackupStoreOptions,
  ) {
    this.now = options.now ?? Date.now
  }

  async save(mints: string[]): Promise<Result<void, MintBackupError>> {
    const seed = this.options.getSeed()
    if (!seed) return Err('locked')
    const list = cleanMints(mints)
    if (list.length === 0) return Err('empty')

    const keys = deriveMintBackupKeyPair(seed)
    // A relay keeps the newer of two events with the same address, so this one must be newer than the
    // copy already there (written by another device, Cashu.me, or by this one before its clock moved).
    const seconds = Math.max(Math.floor(this.now() / 1000), (await this.newestSeconds(keys.publicKeyHex)) + 1)
    const event = signEvent(
      {
        pubkey: keys.publicKeyHex,
        created_at: seconds,
        kind: NOSTR_KINDS.PARAMETERIZED_REPLACEABLE,
        tags: [['d', MINT_BACKUP_IDENTIFIER]],
        content: encrypt(
          JSON.stringify({ mints: list, timestamp: seconds }),
          getConversationKey(keys.privateKeyHex, keys.publicKeyHex),
        ),
      },
      keys.privateKeyHex,
    )
    try {
      await this.gateway.publishSigned(event)
    } catch {
      return Err('unavailable')
    }
    return Ok(undefined)
  }

  /** `created_at` of the newest copy on the relays; 0 when there is none or they cannot be asked. */
  private async newestSeconds(author: string): Promise<number> {
    try {
      const found = await this.gateway.queryEvents([
        { kinds: [NOSTR_KINDS.PARAMETERIZED_REPLACEABLE], authors: [author], '#d': [MINT_BACKUP_IDENTIFIER], limit: 10 },
      ])
      return found
        .filter((e) => e.pubkey === author && e.kind === NOSTR_KINDS.PARAMETERIZED_REPLACEABLE && signed(e))
        .reduce((newest, e) => Math.max(newest, e.created_at), 0)
    } catch {
      return 0
    }
  }
}

/** nostr-tools throws, rather than answering false, for an event of the wrong shape. */
function signed(event: NostrEvent): boolean {
  try {
    return verifyEventSignature(event)
  } catch {
    return false
  }
}

/** http(s) addresses only, in the order given, each once. */
function cleanMints(mints: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const mint of mints) {
    if (typeof mint !== 'string') continue
    const url = normalizeMintUrl(mint)
    try {
      const protocol = new URL(url).protocol
      if (protocol !== 'https:' && protocol !== 'http:') continue
    } catch {
      continue
    }
    const key = mintUrlKey(url)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(url)
  }
  return out
}
