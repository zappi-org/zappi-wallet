import type { Result } from '@/core/domain/result'

/**
 * - `locked`: the wallet is locked, so there is no seed to derive the backup key from.
 * - `empty`: there is no mint to save. A list with nothing in it would replace a good copy, so it is not saved.
 * - `unavailable`: the storage could not be reached or written to.
 */
export type MintBackupError = 'locked' | 'empty' | 'unavailable'

/** Keeps an encrypted copy of my mint list where the same seed can find it again. */
export interface MintBackupStore {
  /** Replaces the stored copy with `mints`. Addresses that are not http(s) and repeats are left out. */
  save(mints: string[]): Promise<Result<void, MintBackupError>>
}
