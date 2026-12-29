/**
 * The sealed push target for this device's current push subscription.
 *
 * Sealing is random, so sealing the same subscription twice gives two different strings. My card
 * must not change just because the app started, so the string is kept and reused for as long as the
 * subscription it was made from is the current one.
 */

export interface PushTargetStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

const KEY = 'zappi-push-target'

export class PushTargetCache {
  private readonly listeners = new Set<() => void>()

  constructor(private readonly storage: PushTargetStorage | null = defaultStorage()) {}

  private read(): { identity: string; target: string } | null {
    try {
      const raw = this.storage?.getItem(KEY)
      if (!raw) return null
      const value = JSON.parse(raw) as { identity?: unknown; target?: unknown }
      return typeof value.identity === 'string' && typeof value.target === 'string'
        ? { identity: value.identity, target: value.target }
        : null
    } catch {
      return null
    }
  }

  /** The sealed target, or undefined when push is off or nothing is sealed yet. */
  get(): string | undefined {
    return this.read()?.target
  }

  /** The sealed target made from this subscription, if there is one. */
  getFor(identity: string): string | undefined {
    const held = this.read()
    return held?.identity === identity ? held.target : undefined
  }

  set(identity: string, target: string): void {
    try {
      this.storage?.setItem(KEY, JSON.stringify({ identity, target }))
    } catch {
      // Storage full or blocked: the card goes without a push target. Keeping the old one would offer
      // friends a subscription that is no longer the browser's.
      this.clear()
      return
    }
    this.notify()
  }

  clear(): void {
    const held = this.read() !== null
    try {
      this.storage?.removeItem(KEY) // also takes out an entry that cannot be read
    } catch {
      return
    }
    if (held) this.notify()
  }

  /** Calls `listener` whenever the target changes; returns how to stop. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

function defaultStorage(): PushTargetStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}
