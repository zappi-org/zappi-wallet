import { NOSTR_KINDS } from '@/core/constants'
import type { BackupSnapshot } from '@/core/domain/backup'
import { parseSnapshot } from '@/core/domain/backup'
import type { NostrEvent } from '@/core/domain/nostr'
import { Err, Ok, type Result } from '@/core/domain/result'
import type { BackupStore, BackupStoreError } from '@/core/ports/driven/backup-store.port'
import type { KeyManager } from '@/core/ports/driven/key-manager.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import { decrypt, encrypt, getConversationKey, signEvent, verifyEventSignature } from './internal/nostr-crypto'
import { deriveSeedKeyPair, normalizeMnemonic } from './internal/seed-key'

// Not shared with Cashu.me: this key must stay unrelated to the mint-list backup key.
const BACKUP_DOMAIN_SEPARATOR = 'zappi-contacts-backup-v1'
const HEAD_D_TAG = 'contacts'
/** Characters of compressed text per event. NIP-44 takes up to 65535 bytes of plaintext. */
const DEFAULT_PAGE_CHARS = 40_000
const MAX_PAGES = 200
/** Upper bound on what a compressed backup may unpack to, so a hostile one cannot fill memory. */
const MAX_UNPACKED_BYTES = 16 * 1024 * 1024

/**
 * What one event carries. Page 0 is the head and sits under `d=contacts`; page i of slot s under
 * `d=contacts:s:i`. A save writes its pages into the slot the current head does not use, so a
 * save that stops before its head is out leaves the current backup whole.
 */
interface Page {
  g: string // generation: pages of one save share it
  s: 0 | 1 // slot the pages of this save sit in
  n: number // number of pages
  i: number // this page's number
  d: string // slice of the compressed, base64 backup
}

export interface NostrBackupStoreOptions {
  /** The wallet seed, or null while locked. */
  getSeed: () => Uint8Array | null
  /**
   * Relays to connect to before reading the backup of another wallet (`load({ mnemonic })`).
   * Connecting replaces the gateway's relay set, so reading this wallet's own backup never does it.
   */
  getRelays?: () => string[]
  /** Characters per event; can only make pages smaller than the default, which is what NIP-44 allows. */
  pageChars?: number
}

export class NostrBackupStore implements BackupStore {
  constructor(
    private readonly gateway: NostrGateway,
    private readonly keyManager: Pick<KeyManager, 'validateMnemonic' | 'deriveBip39Seed'>,
    private readonly options: NostrBackupStoreOptions,
  ) {}

  async save(snapshot: BackupSnapshot): Promise<Result<void, BackupStoreError>> {
    const keys = this.keys()
    if (!keys) return Err('locked')

    const text = toBase64(await pack(new TextEncoder().encode(JSON.stringify(snapshot))))
    const size = Math.min(this.options.pageChars ?? DEFAULT_PAGE_CHARS, DEFAULT_PAGE_CHARS)
    const slices: string[] = []
    for (let at = 0; at < text.length; at += size) slices.push(text.slice(at, at + size))
    if (slices.length > MAX_PAGES) return Err('unavailable')

    const prior = await this.newestHead(keys)
    const slot: 0 | 1 = prior ? (prior.slot === 0 ? 1 : 0) : 0
    // One second after the head it replaces, so two saves in one second never tie.
    const createdAt = Math.max(Math.floor(Date.now() / 1000), (prior?.createdAt ?? 0) + 1)
    try {
      // The head goes last: until it names the new generation, readers keep using the old one.
      for (let i = slices.length - 1; i >= 0; i--) {
        const page: Page = { g: snapshot.generation, s: slot, n: slices.length, i, d: slices[i] }
        const event = signEvent(
          {
            pubkey: keys.publicKeyHex,
            created_at: createdAt,
            kind: NOSTR_KINDS.ACCOUNT_BACKUP,
            tags: [['d', dTag(slot, i)]],
            content: encrypt(JSON.stringify(page), keys.conversationKey),
          },
          keys.privateKeyHex,
        )
        await this.gateway.publishSigned(event)
      }
    } catch {
      return Err('unavailable')
    }
    return Ok(undefined)
  }

  async load(from?: { mnemonic: string }): Promise<Result<BackupSnapshot | null, BackupStoreError>> {
    const keys = from ? this.keysOfPhrase(from.mnemonic) : this.keys()
    if (!keys) return Err(from ? 'invalid' : 'locked')

    const relays = from ? (this.options.getRelays?.() ?? []) : []
    try {
      if (relays.length > 0) await this.gateway.connect(relays)
      // connect() does not throw for relays it cannot reach, and a query with no relay answers with
      // nothing: that must not read as "no backup", or a restore would overwrite the real one.
      if (!this.gateway.getRelayStatus().some((r) => r.connected)) return Err('unavailable')
      const found = await this.gateway.queryEvents([
        { kinds: [NOSTR_KINDS.ACCOUNT_BACKUP], authors: [keys.publicKeyHex], '#d': [HEAD_D_TAG], limit: 10 },
      ])
      const heads = newestFirst(found, keys.publicKeyHex)
      if (heads.length === 0) return Ok(null)

      let failure: BackupStoreError = 'corrupt'
      for (const [at, head] of heads.entries()) {
        const read = await this.read(head, keys)
        if (read.ok) return read
        if (at === 0) failure = read.error // report why the newest copy failed, not an older one
      }
      return Err(failure)
    } catch {
      return Err('unavailable')
    }
  }

  private async read(head: NostrEvent, keys: Keys): Promise<Result<BackupSnapshot, BackupStoreError>> {
    const first = openPage(head, keys.conversationKey)
    if (!first || first.i !== 0) return Err('corrupt')

    const slices = [first.d]
    if (first.n > 1) {
      const wanted = Array.from({ length: first.n - 1 }, (_, k) => dTag(first.s, k + 1))
      const found = await this.gateway.queryEvents([
        { kinds: [NOSTR_KINDS.ACCOUNT_BACKUP], authors: [keys.publicKeyHex], '#d': wanted, limit: first.n * 5 },
      ])
      for (const event of newestFirst(found, keys.publicKeyHex)) {
        const page = openPage(event, keys.conversationKey)
        // A page of another save (other generation) or one that sits under the wrong d tag is not ours.
        if (!page || page.g !== first.g || page.s !== first.s || page.n !== first.n || page.i < 1) continue
        if (event.tags.find((t) => t[0] === 'd')?.[1] !== dTag(page.s, page.i)) continue
        slices[page.i] ??= page.d
      }
      for (let i = 0; i < first.n; i++) if (slices[i] === undefined) return Err('incomplete')
    }

    try {
      const bytes = await unpack(fromBase64(slices.join('')))
      if (!bytes) return Err('corrupt')
      const parsed = parseSnapshot(JSON.parse(new TextDecoder().decode(bytes)))
      return parsed.ok ? Ok(parsed.value) : Err(parsed.error === 'unsupported-version' ? 'unsupported-version' : 'corrupt')
    } catch {
      return Err('corrupt')
    }
  }

  /** The newest head on the relays and the slot it uses; null when there is none or they cannot be asked. */
  private async newestHead(keys: Keys): Promise<{ slot: 0 | 1; createdAt: number } | null> {
    try {
      const found = await this.gateway.queryEvents([
        { kinds: [NOSTR_KINDS.ACCOUNT_BACKUP], authors: [keys.publicKeyHex], '#d': [HEAD_D_TAG], limit: 10 },
      ])
      const head = newestFirst(found, keys.publicKeyHex)[0]
      if (!head) return null
      return { slot: openPage(head, keys.conversationKey)?.s ?? 0, createdAt: head.created_at }
    } catch {
      return null
    }
  }

  private keysOfPhrase(mnemonic: string): Keys | null {
    const phrase = normalizeMnemonic(mnemonic)
    return this.keyManager.validateMnemonic(phrase) ? this.keysOf(this.keyManager.deriveBip39Seed(phrase)) : null
  }

  private keys(): Keys | null {
    const seed = this.options.getSeed()
    return seed ? this.keysOf(seed) : null
  }

  private keysOf(seed: Uint8Array): Keys {
    const pair = deriveSeedKeyPair(seed, BACKUP_DOMAIN_SEPARATOR)
    return { ...pair, conversationKey: getConversationKey(pair.privateKeyHex, pair.publicKeyHex) }
  }
}

interface Keys {
  privateKeyHex: string
  publicKeyHex: string
  conversationKey: Uint8Array
}

const dTag = (slot: number, page: number): string => (page === 0 ? HEAD_D_TAG : `${HEAD_D_TAG}:${slot}:${page}`)

function newestFirst(events: NostrEvent[], author: string): NostrEvent[] {
  return events
    .filter((e) => e.pubkey === author && e.kind === NOSTR_KINDS.ACCOUNT_BACKUP && hasValidSignature(e))
    .sort((a, b) => b.created_at - a.created_at)
}

/** nostr-tools throws, rather than answering false, for an event of the wrong shape. */
function hasValidSignature(event: NostrEvent): boolean {
  try {
    return verifyEventSignature(event)
  } catch {
    return false
  }
}

function openPage(event: NostrEvent, conversationKey: Uint8Array): Page | null {
  try {
    const page = JSON.parse(decrypt(event.content, conversationKey)) as Partial<Page>
    const ok =
      typeof page.g === 'string' &&
      typeof page.d === 'string' &&
      (page.s === 0 || page.s === 1) &&
      Number.isInteger(page.n) && page.n! >= 1 && page.n! <= MAX_PAGES &&
      Number.isInteger(page.i) && page.i! >= 0 && page.i! < page.n!
    return ok ? (page as Page) : null
  } catch {
    return null
  }
}

// ─── bytes ───

async function pack(bytes: Uint8Array): Promise<Uint8Array> {
  const out = await collect(streamOf(bytes).pipeThrough(new CompressionStream('gzip')), Infinity)
  return out as Uint8Array
}

/** Null when it unpacks to more than the cap. Throws on data that is not gzip. */
function unpack(bytes: Uint8Array): Promise<Uint8Array | null> {
  return collect(streamOf(bytes).pipeThrough(new DecompressionStream('gzip')), MAX_UNPACKED_BYTES)
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array<ArrayBuffer>> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes))
      controller.close()
    },
  })
}

async function collect(stream: ReadableStream<Uint8Array>, cap: number): Promise<Uint8Array | null> {
  const reader = stream.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > cap) {
      await reader.cancel()
      return null
    }
    parts.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}
