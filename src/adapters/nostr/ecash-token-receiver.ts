/**
 * EcashTokenReceiver — adapter layer.
 *
 * NIP-17 gift wrap receive → decrypt/verify → create PendingTransfer → persist to store.
 * The relay subscription lives in composition/incoming-subscription.ts; this class only
 * handles the ecash messages routed to it.
 *
 * This receiver only handles discovery; the resulting PendingTransfer is managed by
 * TransferLifecycleService. Decryption happens inside NostrGatewayAdapter, so this receiver
 * receives an UnwrappedMessage (content, sender, eventId).
 */

import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { EventBus } from '@/core/events/event-bus'
import type { PendingTransferStore } from '@/core/ports/driven/pending-transfer-store.port'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import type { RecoveryStore } from '@/core/ports/driven/recovery-store.port'
import type { TrustedMintProvider } from '@/core/ports/driven/trusted-mint-provider.port'
import type { IncomingReviewQueue } from '@/core/ports/driven/incoming-review-queue.port'
import type { TokenCodec } from '@/core/ports/driven/token-codec.port'
import { createPendingTransfer } from '@/core/domain/pending-transfer'
import { toNumber } from '@/core/domain/amount'
import { coversRequest, isOpenForEcash } from '@/core/domain/receive-request'
import type { ReceiveRequestRepository } from '@/core/ports/driven/receive-request.repository.port'
import type { Relation } from '@/core/domain/relation'
import { classifySender, decideIncomingToken } from '@/core/domain/incoming-token-decision'
import { incrementNetCounter } from '@/adapters/telemetry/net-counters'
import type { IncomingContext } from '@/core/ports/driven/incoming-message-sink.port'
import {
  parseGiftWrapTokenContent,
  type GiftWrapTokenCandidate,
} from '@/core/domain/gift-wrap-token'

export class EcashTokenReceiver {
  constructor(
    private readonly transferStore: PendingTransferStore,
    private readonly eventBus: EventBus,
    private readonly processedStore: ProcessedStore,
    private readonly recoveryStore: RecoveryStore,
    private readonly trustedMintProvider: TrustedMintProvider,
    private readonly incomingReviewQueue: IncomingReviewQueue,
    private readonly tokenCodec: TokenCodec,
    private readonly getPendingRequestId: () => string | null,
    /** The relation I hold with a sender; null when there is none. */
    private readonly getSenderRelation: (pubkey: string) => Promise<Pick<Relation, 'state'> | null>,
    /** The requests I made, to tell a payment of one of them from a token nobody asked for. */
    private readonly receiveRequests: Pick<ReceiveRequestRepository, 'findByPaymentRef'>,
  ) {}

  // Two relays can deliver the same event concurrently — the async dedup
  // checks below all race, so a same-event message must wait its turn out.
  private readonly inflightEventIds = new Set<string>()

  // The event that took each request's payment on its own, so a second payment of the same request waits for
  // my say. Held in memory only: after a restart, a payment arriving before the first one settles may also be taken.
  private readonly claimedRequests = new Map<string, string>()

  /** True when the message is an ecash token (any supported format). The router uses this to pick us. */
  matches(msg: UnwrappedMessage): boolean {
    return parseGiftWrapTokenContent(msg.content, msg.eventId) !== null
  }

  async handleMessage(msg: UnwrappedMessage, ctx: IncomingContext): Promise<void> {
    if (this.inflightEventIds.has(msg.eventId)) {
      incrementNetCounter('giftwrap_events_deduped')
      return
    }
    this.inflightEventIds.add(msg.eventId)
    try {
      await this.processMessage(msg, ctx.source)
    } finally {
      this.inflightEventIds.delete(msg.eventId)
    }
  }

  private async processMessage(msg: UnwrappedMessage, source: IncomingContext['source']): Promise<void> {

    // 1. Skip if RecoveryService already processed this eventId (prevents recovery-sync duplicates).
    if (await this.recoveryStore.isProcessed(msg.eventId)) {
      console.log('[EcashTokenReceiver] Already recovered:', msg.eventId.substring(0, 8))
      incrementNetCounter('giftwrap_events_deduped')
      return
    }

    // 2. Skip if GiftWrapWatcher/IncomingPaymentService already processed this eventId.
    if (await this.processedStore.exists(msg.eventId)) {
      console.log('[EcashTokenReceiver] Already processed:', msg.eventId.substring(0, 8))
      incrementNetCounter('giftwrap_events_deduped')
      return
    }

    // 3. Skip duplicate TLS PendingTransfers.
    const existing = await this.transferStore.listByTxId(msg.eventId)
    if (existing.length > 0) {
      console.log('[EcashTokenReceiver] Already in transfers:', msg.eventId.substring(0, 8))
      incrementNetCounter('giftwrap_events_deduped')
      return
    }

    // Ordering contract: mark processed only immediately before/after each branch's durable
    // action (review enqueue / transfer creation). Marking in bulk before parsing would mean a
    // crash between the mark and the enqueue makes replay hit dedup and the token is lost forever.
    // The wider receiver↔recovery concurrency window from deferred marking is accepted — enqueue is
    // PK-idempotent, and the transfer path is kept just as narrow by marking right before the branch.
    const markProcessed = (result: 'pending' | 'skipped') =>
      this.processedStore.save({
        externalId: msg.eventId,
        processedAt: Date.now(),
        result,
      })

    // 4. Parse the five message formats.
    const candidate = parseGiftWrapTokenContent(msg.content, msg.eventId, {
      // The open request belongs to what the user is waiting on now; a replayed old token must not attach to it.
      pendingRequestId: source === 'live' ? this.getPendingRequestId() : null,
    })
    // The router only sends us messages that `matches`; anything else is recorded as seen by its fallback.
    if (!candidate) return

    const parsed = this.materializeCandidate(candidate)
    if (!parsed) {
      await markProcessed('skipped')
      return
    }

    // 5. Check mint trust.
    let info: { mint: string; amount: import('@/core/domain/amount').Amount; memo?: string }
    try {
      info = this.tokenCodec.inspectCashuToken(parsed.token)
    } catch (error) {
      // Undecodable token — a permanent defect, so mark it terminal (retry is pointless).
      console.warn('[EcashTokenReceiver] Failed to inspect token:', error)
      await markProcessed('skipped')
      return
    }

    const trusted = await this.trustedMintProvider.hasTrustedMint(info.mint)
    // A failed read throws before anything is marked, so a replay decides again.
    const sender = classifySender(await this.getSenderRelation(msg.sender))
    const openRequestId = await this.openRequestPaidBy(parsed.senderRequestId, info.amount)
    // No await from here to the claim: two payments of one request cannot both pass.
    const claimedByAnother = openRequestId !== null && this.claimedRequests.get(openRequestId) !== undefined
      && this.claimedRequests.get(openRequestId) !== msg.eventId
    const paysOpenRequest = openRequestId !== null && !claimedByAnother
    const decision = decideIncomingToken({ sender, mintTrusted: trusted, paysOpenRequest })
    if (decision === 'receive' && paysOpenRequest) this.claimedRequests.set(openRequestId, msg.eventId)
    if (decision === 'ignore') {
      // A blocked sender's token is not kept; marked so a replay does not decide again.
      await markProcessed('skipped')
      return
    }
    if (decision === 'review') {
      // Not taken on its own (an unfamiliar sender or a mint I have not trusted): enqueue to the review queue
      // and await user confirmation (no transfer created).
      // Mark only after the durable enqueue completes — if it dies in between it stays unmarked, so
      // replay re-enqueues (idempotent).
      await this.incomingReviewQueue.enqueue({
        externalId: msg.eventId,
        token: {
          type: 'cashu-token',
          token: parsed.token,
          amount: info.amount,
          mintUrl: info.mint,
          memo: parsed.memo,
        },
        queuedAt: Date.now(),
        requestId: parsed.requestId,
        senderPubkey: msg.sender,
        txId: parsed.txId,
        source: 'gift-wrap',
      })
      await markProcessed('pending')
      return
    }

    // Narrow the concurrency window with recovery: mark right before transfer creation.
    await markProcessed('pending')

    // 6. Trusted: create the PendingTransfer (direction: incoming).
    const transfer = createPendingTransfer({
      id: crypto.randomUUID(),
      txId: msg.eventId, // eventId serves as a temporary txId, linked to a Transaction later
      direction: 'incoming',
      finality: 'deferred',
      onExpiry: 'expire',
      amount: toNumber(info.amount),
      transportRef: {
        type: 'nostr-giftwrap',
        protocol: 'ecash',
        eventId: msg.eventId,
        sender: msg.sender,
        content: msg.content,
        token: parsed.token,
        mintUrl: info.mint,
        memo: parsed.memo,
        requestId: parsed.requestId,
        txId: parsed.txId,
      },
      now: Date.now(),
    })

    // 7. Persist.
    await this.transferStore.create(transfer)

    // 8. Notify the UI → TLS auto-redeems.
    this.eventBus.emit({
      type: 'incoming:received',
      payload: { transfer },
    })
  }

  /**
   * The id the message carries when it is one of my requests that is still open and this token pays it in
   * full; null otherwise. Only an id the sender wrote counts: one the app stamps on a bare token because a
   * request is on screen says nothing about who sent it. A failed read throws before anything is marked,
   * so a replay decides again.
   */
  private async openRequestPaidBy(
    requestId: string | undefined,
    paid: import('@/core/domain/amount').Amount,
  ): Promise<string | null> {
    if (!requestId) return null
    const request = await this.receiveRequests.findByPaymentRef(requestId)
    return request && isOpenForEcash(request, requestId, Date.now()) && coversRequest(request, paid) ? requestId : null
  }

  private materializeCandidate(candidate: GiftWrapTokenCandidate): {
    token: string
    txId: string
    requestId?: string
    senderRequestId?: string
    memo?: string
  } | null {
    if (candidate.kind === 'encoded-token') {
      return {
        token: candidate.token,
        txId: candidate.txId,
        requestId: candidate.requestId,
        senderRequestId: candidate.senderRequestId,
        memo: candidate.memo,
      }
    }

    try {
      return {
        token: this.tokenCodec.encodeCashuToken({
          mint: candidate.mint,
          unit: candidate.unit,
          proofs: candidate.proofs,
          memo: candidate.memo,
        }),
        txId: candidate.txId,
        requestId: candidate.requestId,
        senderRequestId: candidate.senderRequestId,
        memo: candidate.memo,
      }
    } catch (err) {
      console.warn('[EcashTokenReceiver] Failed to encode Cashu JSON token:', err)
      return null
    }
  }
}
