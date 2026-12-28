/**
 * MintBackupRefresher — keeps the encrypted copy of my mint list current, so a wallet restored
 * from the same seed finds its mints. Saved on the first start and whenever the list changes,
 * in its order. A list with nothing in it is never saved over a good one (the store refuses it).
 */

import type { MintBackupStore } from '@/core/ports/driven/mint-backup-store.port'
import { SETTINGS_SYNC_DELAY_MS, SettingsSync } from './settings-sync'

export class MintBackupRefresher extends SettingsSync {
  /**
   * `onStored` runs once the stored copy holds the current list: after each save, and at a start
   * where the list is the one saved before. A list not yet saved is saved first (a change made while
   * the app was closed), so nothing that depends on the copy happens ahead of it. It must not throw.
   */
  constructor(
    store: Pick<MintBackupStore, 'save'>,
    private readonly getMints: () => string[],
    listen: (onChange: () => void) => () => void,
    private readonly sent: { get(): string | null; set(value: string): void },
    private readonly onStored: () => Promise<void> = async () => {},
    delayMs: number = SETTINGS_SYNC_DELAY_MS,
  ) {
    super({
      fingerprint: () => JSON.stringify(getMints() ?? []),
      send: async () => {
        const saved = (await store.save(getMints() ?? [])).ok
        if (saved) await onStored()
        return saved
      },
      listen,
      store: sent,
      sendFirst: true,
      delayMs,
      name: 'MintBackup',
    })
  }

  override start(): void {
    super.start()
    // What follows the copy (taking the public list down) may not have happened in the run that saved it.
    if (this.sent.get() === JSON.stringify(this.getMints() ?? [])) void this.onStored()
  }
}
