/**
 * Composition root for AccountBackupUseCase.
 */

import { KeyManagerAdapter } from '@/adapters/crypto/key-manager.adapter'
import { NostrBackupStore } from '@/adapters/nostr/nostr-backup-store.adapter'
import { DexieRelationRepository } from '@/adapters/storage/dexie/dexie-relation.repository'
import { AccountBackupService } from '@/core/services/account-backup.service'
import type { EventBus } from '@/core/events/event-bus'
import type { InboxEpochStore } from '@/core/ports/driven/inbox-epoch.store.port'
import type { ContactRepository } from '@/core/ports/driven/contact.repository.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { AccountBackupUseCase } from '@/core/ports/driving/account-backup.usecase'

export function createAccountBackup(deps: {
  nostrGateway: NostrGateway
  contactRepo: ContactRepository
  bip39Seed: Uint8Array
  eventBus: EventBus
  /** Relays to look on when restoring from another wallet's recovery phrase. */
  getDiscoveryRelays: () => string[]
  /** Where my receive key's number is kept, so the backup carries it. */
  inboxEpoch?: InboxEpochStore
}): AccountBackupUseCase {
  const store = new NostrBackupStore(deps.nostrGateway, new KeyManagerAdapter(), {
    getSeed: () => deps.bip39Seed,
    getRelays: deps.getDiscoveryRelays,
  })
  return new AccountBackupService(store, deps.contactRepo, new DexieRelationRepository(), {
    eventBus: deps.eventBus,
    inboxEpoch: deps.inboxEpoch,
  })
}
