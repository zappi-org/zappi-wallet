/**
 * AccountBackupService — builds the account backup from the contact and relation stores,
 * saves it, and applies a restored one.
 *
 * Merging is `mergeSnapshots` (higher version wins per item); this class only moves items
 * between the stores and the snapshot. It does not decide when to save: a caller does.
 */

import {
  BACKUP_FORMAT_VERSION,
  mergeRelation,
  mergeSnapshots,
  parseSnapshot,
  type BackupContact,
  type BackupRelation,
  type BackupSnapshot,
} from '@/core/domain/backup'
import type { Contact, ContactTombstone } from '@/core/domain/contact'
import type { EventBus } from '@/core/events/event-bus'
import type { Relation } from '@/core/domain/relation'
import { Err, Ok, type Result } from '@/core/domain/result'
import type { BackupStore, BackupStoreError } from '@/core/ports/driven/backup-store.port'
import type { ContactRepository } from '@/core/ports/driven/contact.repository.port'
import type { InboxEpochStore } from '@/core/ports/driven/inbox-epoch.store.port'
import type { RelationRepository } from '@/core/ports/driven/relation.repository.port'
import type { AccountBackupUseCase, RestoreReport } from '@/core/ports/driving/account-backup.usecase'
import { randomChangeId } from './change-id'

export interface AccountBackupServiceOptions {
  /** Told when a restore wrote contacts or relations, so the merged result gets saved. */
  eventBus?: EventBus
  now?: () => number
  newGeneration?: () => string
  /** Where my receive key's number is kept; it goes into the backup and comes back from it. */
  inboxEpoch?: InboxEpochStore
}

export class AccountBackupService implements AccountBackupUseCase {
  /** Runs one call at a time: a save that starts while a restore is still writing would save the half-restored stores. */
  private queue: Promise<unknown> = Promise.resolve()
  private readonly now: () => number
  private readonly newGeneration: () => string
  private readonly eventBus?: EventBus
  private readonly inboxEpoch?: InboxEpochStore
  /** The highest number this wallet has seen, so a store that could not keep it does not lower what is saved. */
  private seenEpoch = 0

  constructor(
    private readonly store: BackupStore,
    private readonly contacts: ContactRepository,
    private readonly relations: RelationRepository,
    options: AccountBackupServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.newGeneration = options.newGeneration ?? randomChangeId
    this.eventBus = options.eventBus
    this.inboxEpoch = options.inboxEpoch
  }

  backupNow(): Promise<Result<void, BackupStoreError>> {
    return this.inTurn(async () => {
      // Read and merge what is stored before every save: another device may have saved since, and
      // a save that skipped the read would drop what that device added.
      const restored = await this.apply()
      if (!restored.ok) return restored
      const snapshot = await this.snapshot()
      // Nothing stored and nothing here: a read that came back empty by mistake would let an empty
      // snapshot replace a real backup, and there is nothing worth saving.
      if (!restored.value.found && snapshot.contacts.length === 0 && snapshot.relations.length === 0) {
        return Ok(undefined)
      }
      // A snapshot the reader would refuse must not be saved: it would block every later read.
      if (!parseSnapshot(snapshot).ok) return Err('invalid')
      return this.store.save(snapshot)
    })
  }

  // `backupNow` applies the stored backup itself and saves right after, so only the two public
  // restores tell the listeners: nobody saves the merged result for them.
  restore(): Promise<Result<RestoreReport, BackupStoreError>> {
    return this.inTurn(() => this.apply()).then((result) => this.announce(result))
  }

  restoreFrom(mnemonic: string): Promise<Result<RestoreReport, BackupStoreError>> {
    return this.inTurn(() => this.apply({ mnemonic })).then((result) => this.announce(result))
  }

  private announce(result: Result<RestoreReport, BackupStoreError>): Result<RestoreReport, BackupStoreError> {
    if (result.ok) {
      if (result.value.contacts > 0) this.eventBus?.emit({ type: 'contacts:changed', payload: {} })
      if (result.value.relations > 0) this.eventBus?.emit({ type: 'relations:changed', payload: {} })
    }
    return result
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.catch(() => undefined)
    return run
  }

  /** With `from`, merges the contacts and blocks of another wallet's backup instead of this wallet's own. */
  private async apply(from?: { mnemonic: string }): Promise<Result<RestoreReport, BackupStoreError>> {
    const loaded = await this.store.load(from)
    if (!loaded.ok) return loaded
    if (!loaded.value) {
      return Ok({ found: false, contacts: 0, relations: 0 })
    }

    const local = await this.snapshot()
    // The backup of another wallet knows who was my friend as that wallet's identity. This wallet is
    // a new identity, so a friend or a request would point at someone who does not know it. Only a
    // block still holds: it is my decision about that person, whoever I am.
    const remote = from
      ? { ...loaded.value, relations: loaded.value.relations.filter((r) => r.state === 'blocked') }
      : loaded.value
    const merged = mergeSnapshots(local, remote)
    // The number of my own receive key belongs to this wallet: another wallet's backup says nothing about it.
    // shortcut: a number that rises after the app started is listened on from the next start.
    if (!from && this.inboxEpoch && merged.inboxEpoch !== undefined) {
      this.seenEpoch = Math.max(this.seenEpoch, merged.inboxEpoch)
      if (merged.inboxEpoch > this.inboxEpoch.get()) this.inboxEpoch.set(merged.inboxEpoch)
    }

    const heldContacts = new Map(local.contacts.map((c) => [c.id, c]))
    const newContacts = merged.contacts.filter((c) => !sameStamp(c, heldContacts.get(c.id)))
    await this.contacts.saveAll(newContacts.map(fromBackupContact))

    const heldRelations = new Map(local.relations.map((r) => [r.pubkey, r]))
    let relationsWritten = 0
    for (const relation of merged.relations) {
      const held = heldRelations.get(relation.pubkey)
      if (sameStamp(relation, held) && relation.closedAt === held?.closedAt) continue
      const written = await this.relations.update(relation.pubkey, (current) => {
        // The record may have changed on this device since it was read: merge again with what is there now.
        const winner = current ? mergeRelation(toBackupRelation(current), relation) : relation
        if (current && sameStamp(winner, current) && winner.closedAt === current.closedAt) {
          return { result: false }
        }
        const source = current && sameStamp(winner, current) ? current.source : 'backup'
        return { save: { ...winner, source }, result: true }
      })
      if (written) relationsWritten++
    }

    return Ok({ found: true, contacts: newContacts.filter((c) => !c.deleted).length, relations: relationsWritten })
  }

  private async snapshot(): Promise<BackupSnapshot> {
    const [contacts, relations] = await Promise.all([this.contacts.listAll(), this.relations.list()])
    // Never earlier than a time the relations hold: a clock that ran fast would otherwise
    // leave a closedAt in the future, and the reader refuses a file like that.
    const latest = relations.reduce(
      (max, r) => Math.max(max, r.closedAt, r.receivedAt ?? 0, r.requestedAt ?? 0, r.answered?.at ?? 0),
      this.now(),
    )
    return {
      format: BACKUP_FORMAT_VERSION,
      generation: this.newGeneration(),
      createdAt: latest,
      contacts: contacts.map(toBackupContact),
      relations: relations.map(toBackupRelation),
      ...(this.inboxEpoch ? { inboxEpoch: Math.max(this.inboxEpoch.get(), this.seenEpoch) } : {}),
    }
  }
}

// shortcut: two copies with the same version and change id are taken as the same copy. They can
// differ: two devices that each upgraded the same pre-versioning contact share version 1 and the
// legacy change id but give their addresses different ids. They stay apart until one edits it.
// Compare content here if that ever matters.
const sameStamp = (a: { version: number; changeId: string }, b?: { version: number; changeId: string }): boolean =>
  !!b && a.version === b.version && a.changeId === b.changeId

function toBackupContact(c: Contact | ContactTombstone): BackupContact {
  if ('deleted' in c) return { id: c.id, version: c.version, changeId: c.changeId, deleted: true }
  const { id, version, changeId, name, addresses, defaultAddressId, createdAt, updatedAt } = c
  return { id, version, changeId, name, addresses, ...(defaultAddressId && { defaultAddressId }), createdAt, updatedAt }
}

function fromBackupContact(c: BackupContact): Contact | ContactTombstone {
  if (c.deleted) return { id: c.id, version: c.version, changeId: c.changeId, deleted: true }
  const { id, version, changeId, name, addresses, defaultAddressId, createdAt, updatedAt } = c
  return { id, version, changeId, name, addresses, ...(defaultAddressId && { defaultAddressId }), createdAt, updatedAt }
}

function toBackupRelation(r: Relation): BackupRelation {
  const { source: _source, ...rest } = r
  return rest
}
