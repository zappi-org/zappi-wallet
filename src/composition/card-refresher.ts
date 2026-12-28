/**
 * CardRefresher — keeps my friends' copy of my contact card current. The card holds my mints and
 * relays; when either changes, each friend gets the new card (see SettingsSync for when).
 * Reordering relays, an address the card leaves out, or any other setting sends nothing.
 */

import { buildContactCard } from '@/core/domain/contact-card'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'
import { SETTINGS_SYNC_DELAY_MS, SettingsSync } from './settings-sync'

export const CARD_REFRESH_DELAY_MS = SETTINGS_SYNC_DELAY_MS

interface CardSource {
  mints: string[]
  relays: string[]
  inboxPub?: string
}

/** The mint order may signal a preference, so it counts; the relay order does not. A new receive key is a change friends must be told. */
const fingerprint = (source: CardSource): string => {
  const card = buildContactCard({ mints: source.mints ?? [], relays: source.relays ?? [], inboxPub: source.inboxPub }, 0)
  return JSON.stringify([card.mints, [...card.relays].sort(), card.inboxPub ?? null])
}

export class CardRefresher extends SettingsSync {
  constructor(
    relation: Pick<RelationUseCase, 'sendCardToFriends'>,
    getSource: () => CardSource,
    listen: (onChange: () => void) => () => void,
    store: { get(): string | null; set(value: string): void },
    delayMs: number = CARD_REFRESH_DELAY_MS,
  ) {
    super({
      fingerprint: () => fingerprint(getSource()),
      send: async () => {
        const { sent, failed } = await relation.sendCardToFriends()
        // Nobody reached: leave it unrecorded so the next start or change tries again.
        // shortcut: a friend missed while others were reached keeps the old card until the next change.
        return sent > 0 || failed === 0
      },
      listen,
      store,
      delayMs,
      name: 'Relation',
    })
  }
}
