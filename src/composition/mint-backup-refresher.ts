/**
 * MintBackupRefresher — keeps the encrypted copy of my mint list current, so a wallet restored
 * from the same seed finds its mints. Saved on the first start and whenever the list changes,
 * in its order. A list with nothing in it is never saved over a good one (the store refuses it).
 */

import type { MintBackupStore } from '@/core/ports/driven/mint-backup-store.port'
import { SETTINGS_SYNC_DELAY_MS, SettingsSync } from './settings-sync'

export class MintBackupRefresher extends SettingsSync {
  constructor(
    store: Pick<MintBackupStore, 'save'>,
    getMints: () => string[],
    listen: (onChange: () => void) => () => void,
    sent: { get(): string | null; set(value: string): void },
    delayMs: number = SETTINGS_SYNC_DELAY_MS,
  ) {
    super({
      fingerprint: () => JSON.stringify(getMints() ?? []),
      send: async () => (await store.save(getMints() ?? [])).ok,
      listen,
      store: sent,
      sendFirst: true,
      delayMs,
      name: 'MintBackup',
    })
  }
}
