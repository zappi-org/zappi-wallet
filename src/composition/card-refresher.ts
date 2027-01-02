/**
 * CardRefresher — keeps my friends' copy of my contact card current. The card holds my mints and
 * relays; when either changes, each friend gets the new card (see SettingsSync for when).
 * Reordering relays, an address the card leaves out, or any other setting sends nothing. A new
 * push target (push turned on, or the browser subscription replaced) is a change; so is turning it off.
 */

import { buildContactCard } from '@/core/domain/contact-card'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'
import { SETTINGS_SYNC_DELAY_MS, SettingsSync } from './settings-sync'

export const CARD_REFRESH_DELAY_MS = SETTINGS_SYNC_DELAY_MS

interface CardSource {
  mints: string[]
  relays: string[]
  inboxPub?: string
  /** The key friends seal notification text to; a change of it is a change of the card. */
  notifyPub?: string
  /** My sealed push target; a change of it is a change of the card. */
  pushTarget?: string
}

/**
 * The mint order may signal a preference, so it counts; the relay order does not. A new receive key is a
 * change friends must be told. A push target is added only when the card carries one, so a fingerprint kept
 * from before push targets still matches and an upgrade alone sends nothing.
 */
const fingerprint = (source: CardSource): string => {
  const card = buildContactCard(
    { mints: source.mints ?? [], relays: source.relays ?? [], inboxPub: source.inboxPub, notifyPub: source.notifyPub, pushTarget: source.pushTarget },
    Date.now(),
  )
  const parts: unknown[] = [card.mints, [...card.relays].sort(), card.inboxPub ?? null]
  if (card.notifyPub) parts.push(card.notifyPub)
  if (card.pushTarget) parts.push(card.pushTarget)
  return JSON.stringify(parts)
}

const memory = (): { get(): string | null; set(value: string): void } => {
  let value: string | null = null
  return { get: () => value, set: (v) => { value = v } }
}

function missedFor(store: { get(): string | null }, fp: string): string[] | undefined {
  try {
    const kept = JSON.parse(store.get() || 'null') as { fp?: string; friends?: string[] } | null
    return kept?.fp === fp && Array.isArray(kept.friends) ? kept.friends : undefined
  } catch {
    return undefined
  }
}

export class CardRefresher extends SettingsSync {
  constructor(
    relation: Pick<RelationUseCase, 'sendCardToFriends'>,
    getSource: () => CardSource,
    listen: (onChange: () => void) => () => void,
    store: { get(): string | null; set(value: string): void },
    delayMs: number = CARD_REFRESH_DELAY_MS,
    /** The friends the current card did not reach, with its fingerprint: kept so a retry or a restart goes to them alone. */
    missedStore: { get(): string | null; set(value: string): void } = memory(),
  ) {
    super({
      fingerprint: () => fingerprint(getSource()),
      send: async () => {
        const fp = fingerprint(getSource())
        // Only for the card that was missed: a changed card goes to everyone.
        const { missed } = await relation.sendCardToFriends(missedFor(missedStore, fp))
        missedStore.set(missed.length > 0 ? JSON.stringify({ fp, friends: missed }) : '')
        // Recorded only when every friend has it, so a missed friend is tried again at the next retry or start.
        // shortcut: a friend who can never be reached is sent the card again at every start, and at every settings change, alone.
        return missed.length === 0
      },
      listen,
      store,
      delayMs,
      name: 'Relation',
    })
  }
}
