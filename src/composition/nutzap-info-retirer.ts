/**
 * Takes my public 10019 (the mint list anyone could read) off the relays, once the same list is
 * safe in the private backup. Without the backup the wallet could not find its mints again after a
 * restore, so this runs only after the backup holds the current list, and tries again at the next
 * save or start when the relays could not be asked.
 *

 * Not connected yet, on purpose: apps before this change need the public list to send to a npub, so
 * the deletion waits for a release after most people have updated. To turn it on, pass this as
 * `onStored` of the MintBackupRefresher in bootstrap.ts, with a SentFingerprintStore(NUTZAP_INFO_RETIRED_KEY).
 *
 * shortcut: a device still on an older app that publishes 10019 again after this ran is not asked
 * again, and a mint that only that device had in 10019 is not in the backup. Revisit when old apps matter less.
 */

import type { ProfileUseCase } from '@/core/ports/driving/profile.usecase'

export function createNutZapInfoRetirer(deps: {
  profile: Pick<ProfileUseCase, 'deleteNutZapInfo'>
  getPubkey: () => string | null
  /** Remembers that the deletion was asked for. */
  done: { get(): string | null; set(value: string): void }
}): () => Promise<void> {
  let running: Promise<void> | null = null
  return () => {
    if (deps.done.get() !== null) return Promise.resolve()
    const pubkey = deps.getPubkey()
    if (!pubkey) return Promise.resolve()
    // One at a time: a backup and a start can ask together.
    running ??= deps.profile
      .deleteNutZapInfo(pubkey)
      // Not after a logout (or a switch of account) that came while the relays were being asked.
      .then(() => { if (deps.getPubkey() === pubkey) deps.done.set('1') })
      .catch(() => console.warn('[Profile] could not ask the relays to delete the public mint list'))
      .finally(() => { running = null })
    return running
  }
}
