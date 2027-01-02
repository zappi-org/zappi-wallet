/**
 * RelayListRefresher — keeps my relay lists (10002, 10050) on my relays and on the discovery
 * relays, so a friend whose relays do not overlap mine can find where to send. Sent on the first
 * start, and after a quiet moment whenever the set of relays changes (their order does not matter).
 * The relays are connected at the change, before the quiet moment ends, so the lists reach the new ones.
 */

import type { ProfileUseCase } from '@/core/ports/driving/profile.usecase'
import { SETTINGS_SYNC_DELAY_MS, SettingsSync } from './settings-sync'

export class RelayListRefresher extends SettingsSync {
  constructor(
    profile: Pick<ProfileUseCase, 'publishAll'>,
    getPubkey: () => string | null,
    getRelays: () => string[],
    listen: (onChange: () => void) => () => void,
    store: { get(): string | null; set(value: string): void },
    delayMs: number = SETTINGS_SYNC_DELAY_MS,
  ) {
    super({
      fingerprint: () => JSON.stringify([...new Set(getRelays() ?? [])].sort()),
      send: async () => {
        const pubkey = getPubkey()
        if (!pubkey) return false
        await profile.publishAll(pubkey, [], getRelays())
        return true
      },
      listen,
      store,
      sendFirst: true,
      delayMs,
      name: 'RelayList',
    })
  }
}
