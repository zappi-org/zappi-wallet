import type { NotifyKeyStore } from '@/core/ports/driven/notify-key.store.port'

export const NOTIFY_KEY_STORAGE_KEY = 'zappi-notify-key'

const HEX64 = /^[0-9a-f]{64}$/

/** A 64-hex key kept in localStorage; anything else reads as no key. */
export class LocalNotifyKeyStore implements NotifyKeyStore {
  /** What this run was given, kept even when storage refuses it, so the card and the service worker still agree. */
  private held: string | null = null

  get(): string | null {
    if (this.held) return this.held
    try {
      const value = localStorage.getItem(NOTIFY_KEY_STORAGE_KEY)
      return value && HEX64.test(value) ? value : null
    } catch {
      return null
    }
  }

  set(secretHex: string): void {
    this.held = secretHex
    try {
      localStorage.setItem(NOTIFY_KEY_STORAGE_KEY, secretHex)
    } catch {
      // Not kept past this run: the next one makes a new key and tells friends.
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
