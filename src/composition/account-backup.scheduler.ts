/**
 * AccountBackupScheduler — decides when the account backup is saved.
 *
 * A change (contacts or relations) saves after a quiet `delayMs`; going to the background saves
 * at once if a save is waiting; starting also schedules one save, so people who already have
 * contacts get a first backup without changing anything. A save that failed because the relays
 * could not be reached is tried again after `RETRY_MS`. The service runs the saves one at a time.
 */

import type { EventBus } from '@/core/events/event-bus'
import type { AccountBackupUseCase } from '@/core/ports/driving/account-backup.usecase'

export const BACKUP_DELAY_MS = 30_000
/** shortcut: a fixed wait between tries while the relays are out of reach, back off if that ever costs too much */
export const BACKUP_RETRY_MS = 5 * 60_000
/** Failures that may pass by themselves; the others (locked, invalid, corrupt, newer format) need a person or an update. */
const RETRYABLE = new Set(['unavailable', 'incomplete'])

export class AccountBackupScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> = Promise.resolve()
  private stopListening: (() => void) | null = null
  private closed = false

  constructor(
    private readonly backup: AccountBackupUseCase,
    private readonly eventBus: EventBus,
    private readonly delayMs: number = BACKUP_DELAY_MS,
    /** Runs after a save that worked: the backup may just have brought friends this device has no cards for. */
    private readonly afterSave?: () => Promise<unknown>,
  ) {}

  start(): void {
    if (this.stopListening) return
    this.closed = false
    const schedule = () => this.schedule()
    const offContacts = this.eventBus.on('contacts:changed', schedule)
    const offRelations = this.eventBus.on('relations:changed', schedule)
    this.stopListening = () => {
      offContacts()
      offRelations()
    }
    this.schedule()
  }

  /** The app is going to the background: save now when a save is waiting. */
  flush(): Promise<void> {
    if (this.timer === null) return this.running
    clearTimeout(this.timer)
    this.timer = null
    return this.save()
  }

  /** Cancels what is waiting and resolves when a save that already started has finished, so a logout can erase the data after it. */
  stop(): Promise<void> {
    this.closed = true
    this.stopListening?.()
    this.stopListening = null
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    return this.running
  }

  private schedule(delayMs: number = this.delayMs): void {
    if (this.closed) return
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.save()
    }, delayMs)
  }

  private save(): Promise<void> {
    // Only the error code is logged: the backup holds contacts.
    this.running = this.backup
      .backupNow()
      .then((result) => {
        if (result.ok) {
          void this.afterSave?.().catch(() => console.warn('[AccountBackup] follow-up after save failed'))
          return
        }
        console.warn('[AccountBackup] save skipped:', result.error)
        if (RETRYABLE.has(result.error)) this.schedule(BACKUP_RETRY_MS)
      })
      .catch(() => {
        console.warn('[AccountBackup] save failed')
        this.schedule(BACKUP_RETRY_MS)
      })
    return this.running
  }
}
