/**
 * NostrPaymentTransport — OutgoingPaymentTransport 어댑터
 *
 * NUT-18 payload 빌드 + 릴레이 탐색 + NIP-17 gift wrap 전송을 캡슐화.
 * nostr-dm.ts의 모든 기능을 흡수하여 대체한다.
 */

import type { ContactCard } from '@/core/domain/contact-card'
import type { FriendCardRepository } from '@/core/ports/driven/friend-card.repository.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { PushWaker } from '@/core/ports/driven/push-waker.port'
import { normalizePubkey, extractRelaysFromNprofile } from './internal/nostr-crypto'
import type {
  OutgoingPaymentTransport,
  OutgoingPaymentParams,
  OutgoingPaymentResult,
} from '@/core/ports/driven/outgoing-payment-transport.port'
import {
  buildPaymentPayload,
  serializePaymentPayload,
  type CashuProof,
} from '@/core/domain/cashu-payment-payload'

export type PaymentTokenDecoder = (token: string) => Promise<{
  mint: string
  unit?: string
  proofs: CashuProof[]
  memo?: string
}>

export class NostrPaymentTransport implements OutgoingPaymentTransport {
  constructor(
    private readonly nostrGateway: NostrGateway,
    private readonly decodeToken: PaymentTokenDecoder,
    /** Cards friends gave me: the relays in one are where that friend wants to be reached. */
    private readonly friendCards?: Pick<FriendCardRepository, 'get'>,
    private readonly now: () => number = Date.now,
    /** Wakes the friend's device once the token is out. Absent: nobody is woken. */
    private readonly waker?: PushWaker,
  ) {}

  async send(params: OutgoingPaymentParams): Promise<OutgoingPaymentResult> {
    const { recipientPubkey, token, memo, requestId } = params

    try {
      const address = classifyAddress(recipientPubkey) //only decode once
      if (!address) {
        return {success :false, error: 'Invalid recipient public key'}
      }

      let relays: string[]
      if (address.type === 'nprofile') {
        relays = address.relays
      } else {
        relays = await this.resolveRelays(address.hex) //pass only hex
        if (relays.length === 0) {
          return { success: false, error: 'No relays available' }
        }
      }
      const { content, sats } = await buildContent(token, this.decodeToken, memo, requestId)

      // A friend's card can name a key to write to instead of their npub.
      const to = (await this.liveCard(address.hex))?.inboxPub ?? address.hex
      await this.nostrGateway.sendGiftWrap({
        recipientPubkey: to,
        content,
        relays,
      })

      // Not awaited: the payment is done, and the friend hearing of it quickly is not worth making the sender wait.
      if (sats !== undefined) void this.waker?.wake({ recipientPubkey: address.hex, amountSats: sats })

      return { success: true }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      console.error('[NostrPaymentTransport] send failed:', error)
      return { success: false, error: errorMsg }
    }
  }

  /** The card a friend gave me, while it is still good. */
  private async liveCard(pubkey: string): Promise<ContactCard | undefined> {
    const card = (await this.friendCards?.get(pubkey))?.card
    return card && card.expiresAt > this.now() ? card : undefined
  }

  /**
   * Discover recipient relay: the card a friend gave me, else their kind:10050 DM Relay List.
   * It is the same order the address resolver judged the recipient by, so a send it let through
   * is not refused here for want of relays.
   * shortcut: no second try on the 10050 list when the card's relays all fail, add it if friends' cards go stale in practice.
   */
  private async resolveRelays(recipientHex: string): Promise<string[]> {
    const card = await this.liveCard(recipientHex)
    if (card && card.relays.length > 0) return card.relays

      try {
        const events = await this.nostrGateway.queryEvents([
          { kinds: [10050], authors: [recipientHex], limit: 1 },
        ])

        if (events.length > 0) {
          const dmRelays = events[0].tags
            .filter((tag: string[]) => tag[0] === 'relay' && tag[1])
            .map((tag: string[]) => tag[1])

          if (dmRelays.length > 0) {
            return dmRelays
          }
        }
      } catch (err) {
        console.warn('[NostrPaymentTransport] kind:10050 lookup failed:', err)
      }
    return []
  }
}

// ─── Pure helpers ───

async function buildContent(
  token: string,
  decodeToken: PaymentTokenDecoder,
  memo?: string,
  requestId?: string,
): Promise<{ content: string; sats?: number }> {
  try {
    const decoded = await decodeToken(token)
    // The friend's device says "sats", so only a token that is in sats can be announced.
    const sats = (decoded.unit || 'sat') === 'sat' ? decoded.proofs.reduce((sum, p) => sum + p.amount, 0) : undefined

    const payload = buildPaymentPayload({
      mint: decoded.mint,
      unit: decoded.unit || 'sat',
      proofs: decoded.proofs as CashuProof[],
      id: requestId,
      memo: memo || decoded.memo,
    })
    return { content: serializePaymentPayload(payload), sats }
  } catch (err) {
    console.warn(
      '[NostrPaymentTransport] Failed to build NUT-18 payload, sending raw token:',
      err,
    )
    return { content: token }
  }
}

type RecipientAddress =
  | { type: 'pubkey'; hex: string }
  | { type: 'nprofile'; hex: string; relays: string[] }

function classifyAddress(input: string): RecipientAddress | null {
  const trimmed = input.trim()
  const hex = normalizePubkey(trimmed)
  if (!hex) return null

  const nprofileRelays = extractRelaysFromNprofile(trimmed)
  if (nprofileRelays.length > 0) {
    return { type: 'nprofile', hex, relays: nprofileRelays }
  }
  return { type: 'pubkey', hex }
}
