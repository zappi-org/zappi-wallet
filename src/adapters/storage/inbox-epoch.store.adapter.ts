import type { InboxEpochStore } from '@/core/ports/driven/inbox-epoch.store.port'

export const INBOX_EPOCH_KEY = 'zappi-inbox-epoch'

/** A whole number kept in localStorage; anything else reads as 0, the first key. */
export class LocalInboxEpochStore implements InboxEpochStore {
  get(): number {
    try {
      const value = Number(localStorage.getItem(INBOX_EPOCH_KEY))
      return Number.isSafeInteger(value) && value > 0 ? value : 0
    } catch {
      return 0
    }
  }

  set(epoch: number): void {
    try {
      localStorage.setItem(INBOX_EPOCH_KEY, String(epoch))
    } catch {
      // Not kept: the next start reads 0 and listens on the first key.
    }
  }

  clear(): void {
    try {
      localStorage.removeItem(INBOX_EPOCH_KEY)
    } catch {
      // Storage is closed to us: a logout must still go on to erase the rest.
    }
  }
}
