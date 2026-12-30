/**
 * NostrPushWaker — PushWaker adapter.
 *
 * Wakes a friend's device through the notification server: a trigger (a gift wrap to the server's
 * key) carrying the push target from the friend's card, and, when the card has a notify key, what I
 * sent sealed so only that device can read it. Triggers go to the relays the server listens on (from
 * the app's build settings); of those, the ones I use myself come first, since I chose them.
 */

import { createPushTriggerWrap, MAX_TRIGGER_TEXT_CHARS } from 'kkachi/trigger'
import type { PushWaker } from '@/core/ports/driven/push-waker.port'
import type { FriendCardRepository } from '@/core/ports/driven/friend-card.repository.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import { sealPushContent } from './internal/push-content'

/** The server's relays that I also use (tried first, since I chose them), and the rest (tried if those fail). */
export function chooseTriggerRelays(serverRelays: string[], mine: string[]): { first: string[]; rest: string[] } {
  const norm = (r: string) => r.replace(/\/+$/, '').toLowerCase()
  const own = new Set(mine.map(norm))
  const shared = serverRelays.filter((r) => own.has(norm(r)))
  if (shared.length === 0) return { first: serverRelays, rest: [] }
  return { first: shared, rest: serverRelays.filter((r) => !own.has(norm(r))) }
}

export class NostrPushWaker implements PushWaker {
  constructor(
    private readonly gateway: Pick<NostrGateway, 'publishSignedTo'>,
    private readonly cards: Pick<FriendCardRepository, 'get'>,
    private readonly deps: {
      /** My Nostr secret key (hex): it seals the text, so the friend's device knows who it is from. */
      senderSecretHex: string
      /** The server key my push targets are sealed to. */
      serverPubkey: string
      /** The relays the server listens on. */
      serverRelays: string[]
      myRelays: () => string[]
    },
    private readonly now: () => number = Date.now,
  ) {}

  async wake(params: { recipientPubkey: string; amountSats: number }): Promise<void> {
    try {
      const card = (await this.cards.get(params.recipientPubkey))?.card
      if (!card?.pushTarget || card.expiresAt <= this.now()) return

      const text = card.notifyPub ? this.seal(card.notifyPub, params.amountSats) : undefined
      const wrap = createPushTriggerWrap(this.deps.serverPubkey, { target: card.pushTarget, ...(text ? { text } : {}) }, Math.floor(this.now() / 1000))
      const { first, rest } = chooseTriggerRelays(this.deps.serverRelays, this.deps.myRelays())
      try {
        await this.gateway.publishSignedTo(wrap, first)
      } catch (error) {
        // The relays I chose did not take it: the others the server listens on still may.
        if (rest.length === 0) throw error
        await this.gateway.publishSignedTo(wrap, rest)
      }
    } catch (error) {
      // Not a reason to fail a payment that already went through; the friend's own sync still finds it.
      console.warn('[PushWaker] could not wake the friend:', error instanceof Error ? error.message : 'unknown')
    }
  }

  private seal(notifyPub: string, amountSats: number): string | undefined {
    try {
      const sealed = sealPushContent(this.deps.senderSecretHex, notifyPub, { sats: amountSats }, this.now())
      // A text the server would refuse costs the friend the whole wake-up; the plain one still arrives.
      return sealed.length <= MAX_TRIGGER_TEXT_CHARS ? sealed : undefined
    } catch {
      return undefined
    }
  }
}
