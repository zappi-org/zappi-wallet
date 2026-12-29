import type { BackupSnapshot } from '@/core/domain/backup'
import type { Result } from '@/core/domain/result'

/**
 * - `locked`: the wallet is locked, so there is no seed to derive the backup key from.
 * - `unavailable`: the storage could not be reached or written to.
 * - `corrupt`: something came back but it cannot be read (wrong key, damaged, not a backup).
 * - `incomplete`: a backup in several pieces is missing a piece.
 * - `unsupported-version`: written by a newer app.
 * - `invalid`: what is to be saved would not pass the backup's own checks, so a later read would fail.
 */
export type BackupStoreError = 'locked' | 'unavailable' | 'corrupt' | 'incomplete' | 'unsupported-version' | 'invalid'

/** Keeps one encrypted copy of the account backup where the same seed can find it again. */
export interface BackupStore {
  /** Replaces the stored copy with `snapshot`. */
  save(snapshot: BackupSnapshot): Promise<Result<void, BackupStoreError>>
  /** The newest readable copy, or `null` when there is none. */
  load(): Promise<Result<BackupSnapshot | null, BackupStoreError>>
}
