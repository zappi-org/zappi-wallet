/**
 * RecoveryService — RecoveryUseCase implementation.
 *
 * Unifies anchor management, missed-token recovery, and failed-swap retry.
 */

import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { AnchorStore, AnchorData } from '@/core/ports/driven/anchor.port'
import type { RecoveryStore } from '@/core/ports/driven/recovery-store.port'
import type { FailedIncomingStore } from '@/core/ports/driven/failed-incoming-store.port'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import type { TokenReceiver } from '@/core/ports/driven/token-receiver.port'
import type { ReceiveRequestUseCase } from '@/core/ports/driving/receive-request.usecase'
import type { GiftwrapCursorStore } from '@/core/ports/driven/giftwrap-cursor-store.port'
import type { IncomingMessageSink } from '@/core/ports/driven/incoming-message-sink.port'
import type { IncomingRecipients } from '@/core/ports/driven/incoming-recipients.port'
import {
  giftwrapCursorKey,
  shouldDeepResync,
  sinceForDeepResync,
} from '@/core/domain/giftwrap-cursor'
import type {
  RecoveryUseCase,
  AnchorCheckResult,
  RetryResult,
  RecoveryStatus,
} from '@/core/ports/driving/recovery.usecase'
import type { FailedIncoming, SyncResult, ProcessedRecord } from '@/core/types'
import { RETRY } from '@/core/constants'

// ─── Anchor constants ───

const ANCHOR_VALIDITY_SECONDS = 2 * 24 * 60 * 60
/** querySync wait cap for full/deep window fetches — the default 5s can't drain the backlog. */
const DEEP_FETCH_MAX_WAIT_MS = 30_000
const ANCHOR_MESSAGE_TYPE = 'zappi-anchor'
const ANCHOR_VERSION = 1
type ReceiveRequestSettlement = Pick<ReceiveRequestUseCase, 'settleByPaymentRef'>

/** One key gift wraps are fetched for: the wallet's own, or a receive key friends write to. */
interface Recipient {
  publicKey: string
  /** The wallet's own key: a failure to read it fails the whole sync. */
  wallet?: boolean
  secret?: string
  unlessBlocked?: boolean
}

interface AnchorMessage {
  type: typeof ANCHOR_MESSAGE_TYPE
  v: typeof ANCHOR_VERSION
  timestamp: number
}

function isAnchorValid(timestamp: number): boolean {
  const now = Date.now()
  const anchorTime = timestamp * 1000
  return (now - anchorTime) < ANCHOR_VALIDITY_SECONDS * 1000
}

// ─── Service ───

export class RecoveryService implements RecoveryUseCase {
  private isSyncing = false

  constructor(
    private readonly nostr: NostrGateway,
    private readonly anchorStore: AnchorStore,
    private readonly recoveryStore: RecoveryStore,
    private readonly failedIncomingStore: FailedIncomingStore,
    private readonly tokenReceiver: TokenReceiver,
    /** Every fetched gift wrap goes here; the router's handlers decide what it is. */
    private readonly incomingSink: IncomingMessageSink,
    private readonly receiveRequest?: ReceiveRequestSettlement,
    private readonly processedStore?: ProcessedStore,
    /** since-cursor store. When not injected, deep-resync is a no-op. */
    private readonly cursorStore?: GiftwrapCursorStore,
    /** Receive keys read besides the wallet's own, each with its own cursor and deep-resync marker. */
    private readonly recipients?: IncomingRecipients,
  ) {}

  private recipientsFor(walletPublicKey: string): Recipient[] {
    return [
      { publicKey: walletPublicKey, wallet: true },
      ...(this.recipients?.extra() ?? []).map((r) => ({
        publicKey: r.pubkey,
        secret: r.secret,
        unlessBlocked: r.unlessBlocked,
      })),
    ]
  }

  // ─── syncAll (orchestration) ───

  async syncAll(params: {
    privateKey: string
    publicKey: string
    relays: string[]
  }): Promise<SyncResult> {
    const { anchor, isRecoveryMode } = await this.check(params)

    if (!anchor) {
      return {
        eventsProcessed: 0,
        failedIncomings: 0,
        errors: [],
        duration: 0,
      }
    }

    // Only reinstall (isRecoveryMode) justifies a full replay; steady state uses the cursor window.
    const result = await this.reconstructState(params, { fullReplay: isRecoveryMode })

    const retryResult = await this.retryFailedIncomings()
    if (retryResult.errors.length > 0) {
      result.errors.push(...retryResult.errors)
    }

    // Safety net for delayed publishing (>2d): a 30-day age check on unlock, since a PWA has no scheduler.
    try {
      const deep = await this.maybeDeepResync(params)
      if (deep) {
        // Fold in deep results so the sync result covers both windows.
        result.eventsProcessed += deep.eventsProcessed
        result.failedIncomings += deep.failedIncomings
        result.errors.push(...deep.errors)
      }
    } catch (error) {
      result.errors.push(`Deep resync failed: ${error}`)
    }

    return result
  }

  /**
   * Manual "full resync" — reinstall-grade full replay.
   * On completion, also resets the deep-resync window (a full replay subsumes it).
   */
  async resyncFull(params: {
    privateKey: string
    publicKey: string
    relays: string[]
  }): Promise<SyncResult> {
    // One list for reading and for marking: a key replaced meanwhile must not be marked unread.
    const recipients = this.recipientsFor(params.publicKey)
    const result = await this.reconstructState(params, { fullReplay: true, recipients })

    const retryResult = await this.retryFailedIncomings()
    if (retryResult.errors.length > 0) {
      result.errors.push(...retryResult.errors)
    }

    // Reset the deep window only on an error-free run, so an isSyncing short-circuit
    // ('Sync already in progress') or a partial failure doesn't consume the 30-day safety net.
    if (this.cursorStore && result.errors.length === 0) {
      for (const recipient of recipients) {
        await this.cursorStore.markDeepResync(giftwrapCursorKey(recipient.publicKey), Date.now()).catch(() => {})
      }
    }

    return result
  }

  /** One re-fetch over the deep-resync window (since last deep-resync − Ω) for each key that is due; bounded. */
  private async maybeDeepResync(params: {
    privateKey: string
    publicKey: string
    relays: string[]
  }): Promise<SyncResult | null> {
    if (!this.cursorStore) return null

    const total: SyncResult = { eventsProcessed: 0, failedIncomings: 0, errors: [], duration: 0 }
    let ran = false
    for (const recipient of this.recipientsFor(params.publicKey)) {
      const key = giftwrapCursorKey(recipient.publicKey)
      const record = await this.cursorStore.load(key)
      const now = Date.now()
      if (!shouldDeepResync(record, now)) continue

      const since = sinceForDeepResync(record)
      console.log('[Recovery] Deep resync (30d age check), since:', since)
      // One key failing, the wallet's included, must not cost the other keys their re-read.
      const result = await this.reconstructState(params, {
        sinceSecOverride: since,
        // If since can't be determined (abnormal), fall back to the full window (avoid loss first).
        fullReplay: since === undefined,
        recipients: [recipient],
      }).catch((error): SyncResult => ({
        eventsProcessed: 0,
        failedIncomings: 0,
        errors: [`Deep resync failed for ${recipient.publicKey.slice(0, 8)}: ${error}`],
        duration: 0,
      }))
      ran = true
      total.eventsProcessed += result.eventsProcessed
      total.failedIncomings += result.failedIncomings
      total.errors.push(...result.errors)

      // Advance the marker only on an error-free run, so an isSyncing short-circuit
      // or a partial failure doesn't silently consume the 30-day safety net.
      if (result.errors.length === 0) {
        await this.cursorStore.markDeepResync(key, now)
      }
    }
    return ran ? total : null
  }

  // ─── Anchor check ───

  private async check(params: {
    privateKey: string
    publicKey: string
    relays: string[]
  }): Promise<AnchorCheckResult> {
    const localAnchor = this.anchorStore.getCachedAnchor()

    if (localAnchor) {
      if (!navigator.onLine) {
        return { anchor: localAnchor, isRecoveryMode: false }
      }

      if (!isAnchorValid(localAnchor.timestamp)) {
        const newAnchor = await this.publishAnchor(params)
        return {
          anchor: newAnchor || localAnchor,
          isRecoveryMode: false,
        }
      }

      return { anchor: localAnchor, isRecoveryMode: false }
    }

    if (!navigator.onLine) {
      return { anchor: null, isRecoveryMode: false }
    }

    const remoteAnchors = await this.fetchAnchors(params)

    if (remoteAnchors.length > 0) {
      const oldestAnchor = remoteAnchors[0]
      const newestAnchor = remoteAnchors[remoteAnchors.length - 1]

      if (!isAnchorValid(newestAnchor.timestamp)) {
        const newAnchor = await this.publishAnchor(params)
        return {
          anchor: newAnchor || newestAnchor,
          isRecoveryMode: true,
          oldestAnchor,
        }
      }

      this.anchorStore.setCachedAnchor(newestAnchor)
      return {
        anchor: newestAnchor,
        isRecoveryMode: true,
        oldestAnchor,
      }
    }

    const newAnchor = await this.publishAnchor(params)
    return { anchor: newAnchor, isRecoveryMode: false }
  }

  // ─── State reconstruction ───

  async reconstructState(
    params: {
      privateKey: string
      publicKey: string
      relays: string[]
    },
    opts?: {
      /** Reinstall or manual full resync — since not applied. */
      fullReplay?: boolean
      /** Explicit window in seconds (e.g. deep-resync) — overrides cursor computation. */
      sinceSecOverride?: number
      /** Read only these keys; by default the wallet's own and every receive key. */
      recipients?: Recipient[]
    },
  ): Promise<SyncResult> {
    const startTime = Date.now()
    const result: SyncResult = {
      eventsProcessed: 0,
      failedIncomings: 0,
      errors: [],
      duration: 0,
    }

    if (this.isSyncing) {
      result.errors.push('Sync already in progress')
      return result
    }

    this.isSyncing = true

    try {
      const recipients = opts?.recipients ?? this.recipientsFor(params.publicKey)
      for (const recipient of recipients) {
        // The wallet key keeps failing the whole sync, as before. A receive key failing must not cost the
        // wallet key its sync, so it is reported and the next one goes on.
        if (recipient.wallet) {
          await this.pull(recipient, params.relays, opts, result)
        } else {
          await this.pull(recipient, params.relays, opts, result).catch((error) => {
            result.errors.push(`Failed to read receive key ${recipient.publicKey.slice(0, 8)}: ${error}`)
          })
        }
      }

      const now = Math.floor(Date.now() / 1000)
      await this.recoveryStore.saveAnchor({ timestamp: now, updatedAt: Date.now() })
    } finally {
      this.isSyncing = false
      result.duration = Date.now() - startTime
    }

    return result
  }

  /** Fetches what was written to one key and sends each message on, as it is, to the handlers. */
  private async pull(
    recipient: Recipient,
    relays: string[],
    opts: { fullReplay?: boolean; sinceSecOverride?: number } | undefined,
    result: SyncResult,
  ): Promise<void> {
    const messages = await this.nostr.fetchGiftWraps({
      recipientPubkey: recipient.publicKey,
      ...(recipient.secret ? { recipientSecret: recipient.secret } : {}),
      relays,
      // Apply the cursor window — ignored if the gateway has no store injected.
      cursor: {
        key: giftwrapCursorKey(recipient.publicKey),
        fullReplay: opts?.fullReplay,
      },
      sinceSecOverride: opts?.sinceSecOverride,
      // Full/deep windows raise the wait cap so a partial 5s fetch can't masquerade as "complete".
      ...(opts?.fullReplay || opts?.sinceSecOverride !== undefined
        ? { maxWaitMs: DEEP_FETCH_MAX_WAIT_MS }
        : {}),
    })

    for (const msg of messages) {
      // The same rule as the live subscription: what a blocked sender wrote to a key I stopped telling
      // friends about is not taken, and with no way to tell who is blocked nothing is.
      if (recipient.unlessBlocked && (!this.recipients || (await this.recipients.isBlocked(msg.sender).catch(() => true)))) {
        continue
      }
      if (await this.recoveryStore.isProcessed(msg.eventId)) {
        continue
      }
      if (this.processedStore && await this.processedStore.exists(msg.eventId)) {
        await this.markProcessed(msg.eventId, 'skipped')
        result.eventsProcessed++
        continue
      }

      // Fetch only: the handlers (ecash included) decide what the message is and own the result.
      // A throwing handler must not mark the event failed — failed counts as processed and it
      // would never return. Replays are harmless: the sink is idempotent.
      try {
        await this.incomingSink.route(msg, { source: 'recovery' })
      } catch (error) {
        result.errors.push(`Failed to route event ${msg.eventId}: ${error}`)
      }
    }
  }

  // ─── Failed swap retry ───

  async retryFailedIncomings(): Promise<RetryResult> {
    const result: RetryResult = { succeeded: 0, failed: 0, errors: [] }
    const items = await this.failedIncomingStore.getRetryable()

    for (const item of items) {
      if (item.lastAttemptAt && item.attemptCount > 0) {
        const delay = Math.min(
          RETRY.INITIAL_DELAY * Math.pow(RETRY.BACKOFF_MULTIPLIER, item.attemptCount - 1),
          RETRY.MAX_DELAY,
        )
        if (Date.now() - item.lastAttemptAt < delay) continue
      }

      if (item.attemptCount >= RETRY.MAX_ATTEMPTS) {
        await this.failedIncomingStore.markAsNonRetryable(item.id)
        result.failed++
        result.errors.push(`Item ${item.id}: max attempts reached`)
        continue
      }

      try {
        if (item.redeemSucceeded) {
          await this.retryReceiveRequestSettlement(item, result)
          continue
        }

        const receiveResult = await this.tokenReceiver.receiveToken(item.payload)

        if (receiveResult.ok) {
          await this.failedIncomingStore.delete(item.id)
          result.succeeded++
        } else {
          const { error } = receiveResult

          await this.failedIncomingStore.update(item.id, {
            isRetryable: error.isRetryable,
            error: error.message,
            errorCode: error.code,
            attemptCount: item.attemptCount + 1,
            lastAttemptAt: Date.now(),
          })

          result.failed++
          result.errors.push(`Item ${item.id}: ${error.code}`)
        }
      } catch (error) {
        result.failed++
        result.errors.push(`Item ${item.id}: ${error}`)
      }
    }

    return result
  }

  private async retryReceiveRequestSettlement(
    item: FailedIncoming,
    result: RetryResult,
  ): Promise<void> {
    if (!this.receiveRequest || !item.receiveRequestPaymentRef || !item.receiveRequestMethod) {
      const error = 'Missing ReceiveRequest settlement retry context'
      await this.failedIncomingStore.update(item.id, {
        isRetryable: false,
        error,
        errorCode: 'RECEIVE_REQUEST_SETTLEMENT_CONTEXT_MISSING',
        attemptCount: item.attemptCount + 1,
        lastAttemptAt: Date.now(),
      })
      result.failed++
      result.errors.push(`Item ${item.id}: RECEIVE_REQUEST_SETTLEMENT_CONTEXT_MISSING`)
      return
    }

    try {
      await this.receiveRequest.settleByPaymentRef(
        item.receiveRequestPaymentRef,
        item.receiveRequestMethod,
      )
      await this.failedIncomingStore.delete(item.id)
      result.succeeded++
    } catch (error) {
      await this.failedIncomingStore.update(item.id, {
        isRetryable: true,
        error: String(error),
        errorCode: 'RECEIVE_REQUEST_SETTLEMENT_FAILED',
        attemptCount: item.attemptCount + 1,
        lastAttemptAt: Date.now(),
      })
      result.failed++
      result.errors.push(`Item ${item.id}: RECEIVE_REQUEST_SETTLEMENT_FAILED`)
    }
  }

  // ─── Queries ───

  async getFailedIncomings() {
    return this.failedIncomingStore.findAll()
  }

  async getSyncStatus(): Promise<RecoveryStatus> {
    const anchor = await this.recoveryStore.getAnchor()
    const pendingItems = await this.failedIncomingStore.getRetryable()

    return {
      hasAnchor: anchor !== null,
      lastSyncAt: anchor?.updatedAt,
      pendingRetries: pendingItems.length,
      isSyncing: this.isSyncing,
    }
  }

  async cleanupOldData(): Promise<void> {
    await this.failedIncomingStore.cleanupNonRetryable(30)
  }

  // ─── Private: anchor ───

  private async publishAnchor(params: {
    publicKey: string
    relays: string[]
  }): Promise<AnchorData | null> {
    try {
      const now = Math.floor(Date.now() / 1000)
      const message: AnchorMessage = {
        type: ANCHOR_MESSAGE_TYPE,
        v: ANCHOR_VERSION,
        timestamp: now,
      }

      const event = await this.nostr.sendGiftWrap({
        recipientPubkey: params.publicKey,
        content: JSON.stringify(message),
        relays: params.relays,
      })

      const anchor: AnchorData = {
        timestamp: now,
        eventId: event.id,
        cachedAt: Date.now(),
      }

      this.anchorStore.setCachedAnchor(anchor)
      return anchor
    } catch (error) {
      console.error('[RecoveryService] Failed to publish anchor:', error)
      return null
    }
  }

  private async fetchAnchors(params: {
    publicKey: string
    relays: string[]
  }): Promise<AnchorData[]> {
    try {
      const messages = await this.nostr.fetchGiftWraps({
        recipientPubkey: params.publicKey,
        relays: params.relays,
      })

      const anchors: AnchorData[] = []
      for (const msg of messages) {
        try {
          const content = JSON.parse(msg.content)
          if (content.type === ANCHOR_MESSAGE_TYPE && content.v === ANCHOR_VERSION) {
            anchors.push({
              timestamp: content.timestamp,
              eventId: msg.eventId,
              cachedAt: Date.now(),
            })
          }
        } catch {
          // Not valid JSON or not an anchor
        }
      }

      anchors.sort((a, b) => a.timestamp - b.timestamp)
      return anchors
    } catch (error) {
      console.error('[RecoveryService] Failed to fetch anchors:', error)
      return []
    }
  }

  // ─── Private: event processing ───

  private async markProcessed(
    externalId: string,
    result: ProcessedRecord['result'],
    txId?: string,
    error?: string,
  ): Promise<void> {
    await this.recoveryStore.markProcessed({
      externalId,
      txId,
      processedAt: Date.now(),
      result,
      error,
    })
    if (this.processedStore) {
      await this.processedStore.save({
        externalId,
        txId,
        processedAt: Date.now(),
        result,
        error,
      })
    }
  }
}
