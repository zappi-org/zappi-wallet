import type { InboxEpochStore } from '@/core/ports/driven/inbox-epoch.store.port'

export const INBOX_EPOCH_KEY = 'zappi-inbox-epoch'

/** A whole number kept in localStorage; anything else reads as 0, the first key. */
export class LocalInboxEpochStore implements InboxEpochStore {
  /** What this run was given, kept even when storage refuses it, so a save in this run still carries it. */
  private held = 0

  get(): number {
    try {
      const value = Number(localStorage.getItem(INBOX_EPOCH_KEY))
      return Math.max(this.held, Number.isSafeInteger(value) && value > 0 ? value : 0)
    } catch {
      return this.held
    }
  }

  set(epoch: number): void {
    this.held = Math.max(this.held, epoch)
    try {
      localStorage.setItem(INBOX_EPOCH_KEY, String(epoch))
    } catch {
      // Not kept past this run: the account backup still gets it, and a restore brings it back.
    }
  }

  clear(): void {
    this.held = 0
    try {
      localStorage.removeItem(INBOX_EPOCH_KEY)
    } catch {
      // Storage is closed to us: a logout must still go on to erase the rest.
    }
  }
}
