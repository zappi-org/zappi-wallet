import type { NotifyKeyStore } from '@/core/ports/driven/notify-key.store.port'

export const NOTIFY_KEY_STORAGE_KEY = 'zappi-notify-key'

const HEX64 = /^[0-9a-f]{64}$/

/** A 64-hex key kept in localStorage; anything else reads as no key. */
export class LocalNotifyKeyStore implements NotifyKeyStore {
  /**
   * What this run was given while storage refuses it, so the card and the service worker still agree. Read only
   * when storage cannot be: another tab or a logout that clears the key must not be undone by a copy kept here.
   */
  private held: string | null = null

  get(): string | null {
    try {
      const value = localStorage.getItem(NOTIFY_KEY_STORAGE_KEY)
      return value && HEX64.test(value) ? value : null
    } catch {
      return this.held
    }
  }

  set(secretHex: string): void {
    try {
      localStorage.setItem(NOTIFY_KEY_STORAGE_KEY, secretHex)
    } catch {
      // Not kept past this run: the next one makes a new key and tells friends.
      this.held = secretHex
    }
  }

  clear(): void {
    this.held = null
    try {
      localStorage.removeItem(NOTIFY_KEY_STORAGE_KEY)
    } catch {
      // Storage is closed to us: a logout must still go on to erase the rest.
    }
  }
}
