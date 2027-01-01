import type { IncomingReviewQueue } from '@/core/ports/driven/incoming-review-queue.port'
import type { ClosedIncomingReview, PendingIncomingReview, ReviewOutcome } from '@/core/types'
import type { Unit } from '@/core/domain/amount'
import { INCOMING_REVIEW } from '@/core/constants'
import { mintUrlKey } from '@/core/domain/mint-url'
import { reviewsOverLimit } from '@/core/domain/incoming-review-limit'
import { getDatabase, type IncomingReviewHistoryRecord, type IncomingReviewRecord } from './schema'

/**
 * Dexie-backed incoming review queue.
 *
 * The old in-memory (Zustand) queue lost reviews on refresh/crash — if the receiver
 * had already marked 'pending' in processedStore, replay would be deduped and the
 * token lost permanently. This adapter treats IndexedDB as the source of truth and
 * demotes Zustand to a UI mirror (notify callbacks). Durable once enqueue/close resolves.
 */
export class DexieIncomingReviewQueue implements IncomingReviewQueue {
  constructor(
    private readonly notify?: {
      onEnqueued?: (review: PendingIncomingReview) => void
      onRemoved?: (externalId: string) => void
      onHeld?: (externalId: string) => void
    },
  ) {}

  async enqueue(review: PendingIncomingReview): Promise<void> {
    // Durable first (PK=externalId — put is idempotent), UI mirror after. A replay must not un-hold a kept token.
    const table = getDatabase().incomingReviews
    await getDatabase().transaction('rw', table, async () => {
      const kept = (await table.get(review.externalId))?.held
      await table.put({ ...toRecord(review), held: kept || review.held })
    })
    this.notify?.onEnqueued?.(review)
    await this.trim()
  }

  async listAll(): Promise<PendingIncomingReview[]> {
    const records = await getDatabase().incomingReviews.orderBy('queuedAt').toArray()
    return records.map(fromRecord)
  }

  async listByMint(mintUrl: string): Promise<PendingIncomingReview[]> {
    // Normalized-comparison scan rather than an index lookup — a queue row's mintUrl is
    // the raw value the sender's wallet encoded into the token, so its :443, case, and
    // trailing-slash notation may differ from the lookup side (the settings' normalized
    // URL). The queue is small, so a full scan is negligible.
    const target = normalizeMintKey(mintUrl)
    const records = await getDatabase().incomingReviews.orderBy('queuedAt').toArray()
    return records.filter((r) => normalizeMintKey(r.mintUrl) === target).map(fromRecord)
  }

  async close(externalId: string, outcome: ReviewOutcome): Promise<void> {
    const db = getDatabase()
    // One transaction: a crash cannot leave the token gone with no record, or both kept.
    await db.transaction('rw', db.incomingReviews, db.incomingReviewHistory, () => this.moveToHistory(externalId, outcome))
    // Also when the row was already gone (another tab closed it): the UI mirror may still show it.
    this.notify?.onRemoved?.(externalId)
  }

  private async moveToHistory(externalId: string, outcome: ReviewOutcome, skipHeld = false): Promise<boolean> {
    const db = getDatabase()
    const row = await db.incomingReviews.get(externalId)
    if (!row || (skipHeld && row.held)) return false
    await db.incomingReviewHistory.put(toHistory(row, outcome, Date.now()))
    await db.incomingReviews.delete(externalId)
    return true
  }

  async hold(externalId: string): Promise<void> {
    const changed = await getDatabase().incomingReviews.update(externalId, { held: true })
    if (changed) this.notify?.onHeld?.(externalId)
  }

  async listClosed(): Promise<ClosedIncomingReview[]> {
    const records = await getDatabase().incomingReviewHistory.orderBy('closedAt').reverse().toArray()
    return records.map(fromHistory)
  }

  // shortcut: a token let go over the limit keeps its 'pending' processed mark (this adapter has no
  // processedStore), which only keeps a replay from bringing it back; mark it skipped if that is ever listed.
  private async trim(): Promise<void> {
    const db = getDatabase()
    // One transaction, so a token the user holds while this runs is not let go.
    const closed = await db.transaction('rw', db.incomingReviews, db.incomingReviewHistory, async () => {
      const rows = await db.incomingReviews.orderBy('queuedAt').toArray()
      const over = reviewsOverLimit(rows.filter((r) => !r.held), INCOMING_REVIEW.WAITING_LIMIT)
      const done: string[] = []
      for (const id of over) if (await this.moveToHistory(id, 'deleted', true)) done.push(id)
      return done
    })
    for (const id of closed) this.notify?.onRemoved?.(id)
  }
}

// Mint-identity comparison key — converges on the app-wide canonical (mintUrlKey).
// Storage stays raw and only comparison keys, so existing rows remain compatible.
// Delta from the old local key: path case is now preserved (paths are case-sensitive resources).
function normalizeMintKey(mintUrl: string): string {
  return mintUrlKey(mintUrl)
}

// bigint has structured-clone differences across IDB implementations, so round-trip it as a string
function toRecord(review: PendingIncomingReview): IncomingReviewRecord {
  return {
    externalId: review.externalId,
    mintUrl: review.token.mintUrl,
    token: review.token.token,
    amountValue: review.token.amount.value.toString(),
    amountUnit: review.token.amount.unit,
    memo: review.token.memo,
    queuedAt: review.queuedAt,
    requestId: review.requestId,
    senderPubkey: review.senderPubkey,
    txId: review.txId,
    source: review.source,
    held: review.held,
  }
}

function fromRecord(record: IncomingReviewRecord): PendingIncomingReview {
  return {
    externalId: record.externalId,
    token: {
      type: 'cashu-token',
      token: record.token,
      amount: { value: BigInt(record.amountValue), unit: record.amountUnit as Unit },
      mintUrl: record.mintUrl,
      memo: record.memo,
    },
    queuedAt: record.queuedAt,
    requestId: record.requestId,
    senderPubkey: record.senderPubkey,
    txId: record.txId,
    source: record.source,
    held: record.held,
  }
}

function toHistory(row: IncomingReviewRecord, outcome: ReviewOutcome, closedAt: number): IncomingReviewHistoryRecord {
  return {
    externalId: row.externalId,
    mintUrl: row.mintUrl,
    amountValue: row.amountValue,
    amountUnit: row.amountUnit,
    memo: row.memo,
    senderPubkey: row.senderPubkey,
    queuedAt: row.queuedAt,
    closedAt,
    outcome,
  }
}

function fromHistory(record: IncomingReviewHistoryRecord): ClosedIncomingReview {
  return {
    externalId: record.externalId,
    mintUrl: record.mintUrl,
    amount: { value: BigInt(record.amountValue), unit: record.amountUnit as Unit },
    memo: record.memo,
    senderPubkey: record.senderPubkey,
    queuedAt: record.queuedAt,
    closedAt: record.closedAt,
    outcome: record.outcome,
  }
}
