/**
 * CardRefresher — keeps my friends' copy of my contact card current.
 *
 * The card holds my mints and relays. When either changes, each friend gets the new card after a
 * quiet `delayMs`, so several changes in a row send one. What counts as a change is the content
 * of the card as it would be built, not the settings object: reordering relays, an address the
 * card leaves out, or any other setting sends nothing.
 *
 * What friends were last sent is kept in `store`, so a change made just before the app closed is
 * sent the next time it starts, and the first start ever only records the current card. A send
 * that reached nobody is not recorded, so the next start or change tries again.
 */

import { buildContactCard } from '@/core/domain/contact-card'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'

export const CARD_REFRESH_DELAY_MS = 5_000

interface CardSource {
  mints: string[]
  relays: string[]
}

/** The mint order may signal a preference, so it counts; the relay order does not. */
const fingerprint = (source: CardSource): string => {
  const card = buildContactCard({ mints: source.mints ?? [], relays: source.relays ?? [] }, 0)
  return JSON.stringify([card.mints, [...card.relays].sort()])
}

export class CardRefresher {
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopListening: (() => void) | null = null
  private running: Promise<void> = Promise.resolve()

  constructor(
    private readonly relation: Pick<RelationUseCase, 'sendCardToFriends'>,
    private readonly getSource: () => CardSource,
    /** Calls `onChange` whenever the settings may have changed; returns how to stop. */
    private readonly listen: (onChange: () => void) => () => void,
    private readonly store: { get(): string | null; set(value: string): void },
    private readonly delayMs: number = CARD_REFRESH_DELAY_MS,
  ) {}

  start(): void {
    if (this.stopListening) return
    const now = fingerprint(this.getSource())
    const sent = this.store.get()
    if (sent === null) this.store.set(now)
    else if (sent !== now) this.schedule() // changed while the app was closed, or the last send failed
    this.stopListening = this.listen(() => this.schedule())
  }

  /** Resolves when a send that already started has finished. */
  stop(): Promise<void> {
    this.stopListening?.()
    this.stopListening = null
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    return this.running
  }

  private schedule(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.running = this.running.then(() => this.send())
    }, this.delayMs)
  }

  private async send(): Promise<void> {
    const target = fingerprint(this.getSource())
    if (target === this.store.get()) return
    try {
      const { sent, failed } = await this.relation.sendCardToFriends()
      // Nobody reached: leave it unrecorded so the next start or change tries again.
      // shortcut: a friend missed while others were reached keeps the old card until the next change.
      if (sent > 0 || failed === 0) this.store.set(target)
    } catch {
      console.warn('[Relation] sending the new card failed')
    }
  }
}
