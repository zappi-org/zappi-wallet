import type { Result } from '@/core/domain/result'
import type { BackupStoreError } from '@/core/ports/driven/backup-store.port'

/** What a restore found and how much of it changed this device. */
export interface RestoreReport {
  /** False when no backup was stored. */
  found: boolean
  /** Contacts and relations written because the backup had a newer copy (or one this device lacked). */
  contacts: number
  relations: number
}

export interface AccountBackupUseCase {
  /**
   * Saves the current contacts and relations. The first call on a device reads the stored
   * backup and merges it in first, so a fresh install cannot overwrite a backup it never saw;
   * it fails with the read's error when that read fails.
   */
  backupNow(): Promise<Result<void, BackupStoreError>>
  /** Reads the stored backup, merges it with this device, and writes what the backup had newer. */
  restore(): Promise<Result<RestoreReport, BackupStoreError>>
}
