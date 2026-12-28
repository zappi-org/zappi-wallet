/**
 * SettingsSync — sends a copy of part of the settings somewhere when that part changes.
 *
 * A change is sent after a quiet `delayMs`, so several changes in a row send once. What counts as
 * a change is the `fingerprint` of the part that is copied, not the settings object, so anything
 * else changing sends nothing.
 *
 * What was last sent is kept in `store`, so a change made just before the app closed is sent the
 * next time it starts. The first start ever either only records the current state (`sendFirst`
 * false) or sends it (true). A send that did not get through is not recorded, so the next start or
 * change tries again.
 */

export const SETTINGS_SYNC_DELAY_MS = 5_000
/** A send that did not get through is tried again after this, up to RETRIES times, e.g. when the relays were not connected yet. */
export const SETTINGS_SYNC_RETRY_MS = 60_000
const RETRIES = 2

export interface SettingsSyncOptions {
  /** Identifies the part of the settings that is copied. Equal strings mean nothing to send. */
  fingerprint: () => string
  /** Sends the copy. True when it got through, so it can be recorded. */
  send: () => Promise<boolean>
  /** Calls `onChange` whenever the settings may have changed; returns how to stop. */
  listen: (onChange: () => void) => () => void
  store: { get(): string | null; set(value: string): void }
  /** Send on the very first start instead of only recording the state. */
  sendFirst?: boolean
  delayMs?: number
  retryMs?: number
  /** For the log line when a send throws. */
  name: string
}

export class SettingsSync {
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopListening: (() => void) | null = null
  private running: Promise<void> = Promise.resolve()
  private retries = 0

  constructor(private readonly options: SettingsSyncOptions) {}

  start(): void {
    if (this.stopListening) return
    const now = this.options.fingerprint()
    const sent = this.options.store.get()
    if (sent === null) {
      if (this.options.sendFirst) this.schedule()
      else this.options.store.set(now)
    } else if (sent !== now) {
      this.schedule() // changed while the app was closed, or the last send failed
    }
    this.stopListening = this.options.listen(() => this.schedule())
  }

  /** Resolves when a send that already started has finished. */
  stop(): Promise<void> {
    this.stopListening?.()
    this.stopListening = null
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    return this.running
  }

  private schedule(delay: number = this.options.delayMs ?? SETTINGS_SYNC_DELAY_MS, fresh = true): void {
    if (fresh) this.retries = 0
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.running = this.running.then(() => this.send())
    }, delay)
  }

  private async send(): Promise<void> {
    const target = this.options.fingerprint()
    if (target === this.options.store.get()) return
    let sent = false
    try {
      sent = await this.options.send()
    } catch {
      console.warn(`[${this.options.name}] sending failed`)
    }
    if (sent) this.options.store.set(target)
    else if (this.stopListening && this.timer === null && this.retries < RETRIES) {
      this.retries++
      this.schedule(this.options.retryMs ?? SETTINGS_SYNC_RETRY_MS, false)
    }
  }
}
