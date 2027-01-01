/**
 * Backup — what the encrypted account backup holds, how two copies of it merge, and how
 * a copy read back from a relay is checked.
 *
 * Pure: no encryption, compression or relays here. An adapter turns a snapshot into bytes.
 * Merging works per item: the copy with the higher `version` wins, then the higher
 * `changeId`, then the one whose content sorts higher. There is no clock and no "keep mine",
 * so two devices always end up with the same winner whichever way round they merge.
 */

import type { ContactAddress, ContactAddressType } from './contact'
import { RELATION_FUTURE_TOLERANCE_MS, type Relation, type RelationState } from './relation'
import { Err, Ok, type Result } from './result'

export const BACKUP_FORMAT_VERSION = 1

/** A contact that was deleted or merged away. Its data is dropped; the mark stays so the
 *  deletion wins over an older copy that still has the contact. */
export interface BackupContactTombstone {
  id: string
  version: number
  changeId: string
  deleted: true
}

export interface BackupContactEntry {
  id: string
  version: number
  changeId: string
  deleted?: false
  name: string
  addresses: ContactAddress[]
  defaultAddressId?: string
  createdAt: number
  updatedAt: number
}

export type BackupContact = BackupContactEntry | BackupContactTombstone

/**
 * A relation as stored in a backup. It has no `source`: that says where a record on one
 * device came from, so it means nothing in a file two devices share. Whoever applies a
 * restored snapshot marks the relations it took from it as `source: 'backup'`.
 */
export type BackupRelation = Omit<Relation, 'source'>

export interface BackupSnapshot {
  format: typeof BACKUP_FORMAT_VERSION
  /** Random id of the write that made this snapshot. A reader of several pages uses it to
   *  tell pages of one write from pages of two. */
  generation: string
  createdAt: number
  contacts: BackupContact[]
  /** Every relation: friends, blocked, waiting requests, and the `none` ones that remember
   *  when I closed a relation (they stop an old request from coming back). */
  relations: BackupRelation[]
  /**
   * Which receive key of this wallet is the current one (it counts up when I replace it). A restore
   * must listen on the same key the friends were told. Absent in a backup from an older app.
   */
  inboxEpoch?: number
}

export type BackupParseError = 'invalid' | 'unsupported-version'

/** Most items a list may hold, longest text, and most addresses on one contact. */
const MAX_ITEMS = 50_000
const MAX_TEXT = 4096
const MAX_ADDRESSES = 100

interface Versioned {
  version: number
  changeId: string
}

const isRecord = (x: unknown): x is Record<string, unknown> => {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false
  const proto = Object.getPrototypeOf(x)
  return proto === Object.prototype || proto === null
}

/** JSON with keys in a fixed order, so equal content always gives the same text. */
function stable(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(stable).join(',')}]`
  if (isRecord(x)) {
    const keys = Object.keys(x).filter((k) => x[k] !== undefined).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stable(x[k])}`).join(',')}}`
  }
  return JSON.stringify(x) ?? 'null'
}

/** True when `b` beats `a`. Only identical content ties, and then it makes no difference who stays. */
function beats(b: Versioned, a: Versioned): boolean {
  if (b.version !== a.version) return b.version > a.version
  if (b.changeId !== a.changeId) return b.changeId > a.changeId
  return stable(b) > stable(a)
}

/** Keeps the winner of every key. `settle` may carry something over from the loser. */
function mergeItems<T extends Versioned>(
  items: T[],
  keyOf: (item: T) => string,
  settle: (winner: T, loser: T) => T = (winner) => winner,
): T[] {
  const byKey = new Map<string, T>()
  for (const item of items) {
    const key = keyOf(item)
    const held = byKey.get(key)
    byKey.set(key, !held ? item : beats(item, held) ? settle(item, held) : settle(held, item))
  }
  return [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, item]) => item)
}

/**
 * Merges what is on this device with what a backup holds. The result keeps `local`'s
 * `generation` and `createdAt`; the caller stamps a new write.
 *
 * `closedAt` is a line that only moves forward ("ignore requests made before this"), so
 * the later one is kept even when the other copy has the higher version. Otherwise a
 * request I already declined could come back.
 */
export function mergeSnapshots(local: BackupSnapshot, remote: BackupSnapshot): BackupSnapshot {
  return {
    ...local,
    contacts: mergeItems([...local.contacts, ...remote.contacts], (c) => c.id),
    relations: mergeItems([...local.relations, ...remote.relations], (r) => r.pubkey, keepLaterClosedAt),
    // Only moves forward: a key I replaced must not come back from an older copy.
    ...(local.inboxEpoch !== undefined || remote.inboxEpoch !== undefined
      ? { inboxEpoch: Math.max(local.inboxEpoch ?? 0, remote.inboxEpoch ?? 0) }
      : {}),
  }
}

const keepLaterClosedAt = (winner: BackupRelation, loser: BackupRelation): BackupRelation =>
  loser.closedAt > winner.closedAt ? { ...winner, closedAt: loser.closedAt } : winner

/** The same rule as `mergeSnapshots`, for two copies of one relation. */
export function mergeRelation(a: BackupRelation, b: BackupRelation): BackupRelation {
  return mergeItems([a, b], (r) => r.pubkey, keepLaterClosedAt)[0]
}

const ADDRESS_TYPES: ContactAddressType[] = ['npub', 'nprofile', 'nip05', 'bolt12', 'custom']
const RELATION_STATES: RelationState[] = ['none', 'outgoing', 'incoming', 'friend', 'blocked']

const text = (x: unknown): x is string => typeof x === 'string' && x.length <= MAX_TEXT
const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
const isTime = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0

function readAddress(a: unknown): ContactAddress | null {
  if (!isRecord(a) || !text(a.id) || a.id === '' || !text(a.value)) return null
  if (!ADDRESS_TYPES.includes(a.type as ContactAddressType)) return null
  if (a.label !== undefined && !text(a.label)) return null
  if (a.capabilities !== undefined && (!isRecord(a.capabilities) || JSON.stringify(a.capabilities).length > MAX_TEXT)) {
    return null
  }
  return {
    id: a.id,
    value: a.value,
    type: a.type as ContactAddressType,
    ...(a.label !== undefined && { label: a.label as string }),
    ...(a.capabilities !== undefined && { capabilities: a.capabilities as Record<string, unknown> }),
  }
}

/** Rebuilt from the fields it knows, so nothing else in the file is carried along. */
function readContact(c: unknown): BackupContact | null {
  if (!isRecord(c) || !text(c.id) || c.id === '' || !isCount(c.version) || !text(c.changeId)) return null
  const head = { id: c.id, version: c.version, changeId: c.changeId }
  if (c.deleted === true) return { ...head, deleted: true }
  if (c.deleted !== undefined && c.deleted !== false) return null
  if (!text(c.name) || !isTime(c.createdAt) || !isTime(c.updatedAt)) return null
  if (!Array.isArray(c.addresses) || c.addresses.length > MAX_ADDRESSES) return null
  const addresses = c.addresses.map(readAddress)
  if (addresses.includes(null)) return null
  const list = addresses as ContactAddress[]
  if (new Set(list.map((a) => a.id)).size !== list.length) return null
  // A default that names no address of the contact is dropped, not an error: the contact itself is fine.
  const defaultAddressId = text(c.defaultAddressId) && list.some((a) => a.id === c.defaultAddressId) ? c.defaultAddressId : undefined
  return {
    ...head, name: c.name, addresses: list,
    ...(defaultAddressId && { defaultAddressId }),
    createdAt: c.createdAt, updatedAt: c.updatedAt,
  }
}

/** `latest` is the newest time the file may hold: a time past the write that stores it is false. */
function readRelation(r: unknown, latest: number): BackupRelation | null {
  if (!isRecord(r) || !text(r.pubkey) || !/^[0-9a-f]{64}$/.test(r.pubkey)) return null
  if (!RELATION_STATES.includes(r.state as RelationState) || !isCount(r.version) || !text(r.changeId)) return null
  if (!isTime(r.closedAt) || r.closedAt > latest) return null
  for (const t of [r.receivedAt, r.requestedAt]) {
    if (t !== undefined && (!isTime(t) || t > latest)) return null
  }
  const answered = readAnswered(r.answered, latest)
  if (answered === null) return null
  if (r.state === 'incoming' && r.receivedAt === undefined) return null
  if (r.state === 'outgoing' && r.requestedAt === undefined) return null
  return {
    pubkey: r.pubkey,
    state: r.state as RelationState,
    version: r.version,
    changeId: r.changeId,
    closedAt: r.closedAt,
    ...(r.receivedAt !== undefined && { receivedAt: r.receivedAt as number }),
    ...(r.requestedAt !== undefined && { requestedAt: r.requestedAt as number }),
    ...(answered && { answered }),
  }
}

/** Absent is fine (undefined); a malformed one fails the whole file like any other bad field (null). */
function readAnswered(a: unknown, latest: number): BackupRelation['answered'] | null | undefined {
  if (a === undefined) return undefined
  if (!isRecord(a) || (a.outcome !== 'accepted' && a.outcome !== 'declined')) return null
  if (!isTime(a.at) || a.at > latest) return null
  return { outcome: a.outcome, at: a.at }
}

function readAll<T>(list: unknown, read: (item: unknown) => T | null, keyOf: (item: T) => string): T[] | null {
  if (!Array.isArray(list) || list.length > MAX_ITEMS) return null
  const items = list.map(read)
  if (items.includes(null)) return null
  const found = items as T[]
  return new Set(found.map(keyOf)).size === found.length ? found : null
}

/**
 * Checks something decoded from a backup and returns a copy built from the fields this app
 * knows. A list with a repeated id, a time later than the write itself, or text over the
 * limit makes the whole file `invalid`.
 */
export function parseSnapshot(input: unknown): Result<BackupSnapshot, BackupParseError> {
  if (!isRecord(input) || typeof input.format !== 'number' || !Number.isSafeInteger(input.format)) return Err('invalid')
  if (input.format > BACKUP_FORMAT_VERSION) return Err('unsupported-version')
  if (input.format !== BACKUP_FORMAT_VERSION) return Err('invalid')
  if (!text(input.generation) || !isTime(input.createdAt)) return Err('invalid')

  const latest = input.createdAt + RELATION_FUTURE_TOLERANCE_MS
  const contacts = readAll(input.contacts, readContact, (c) => c.id)
  const relations = readAll(input.relations, (r) => readRelation(r, latest), (r) => r.pubkey)
  if (!contacts || !relations) return Err('invalid')
  if (input.inboxEpoch !== undefined && !isCount(input.inboxEpoch)) return Err('invalid')

  return Ok({
    format: BACKUP_FORMAT_VERSION,
    generation: input.generation,
    createdAt: input.createdAt,
    contacts,
    relations,
    ...(input.inboxEpoch !== undefined ? { inboxEpoch: input.inboxEpoch } : {}),
  })
}
