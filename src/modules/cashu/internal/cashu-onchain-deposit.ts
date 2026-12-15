/**
 * CashuOnchainDeposit — onchain receive backend (Coco SDK access).
 *
 * One persisted onchain mint quote = one deposit address; the quote list is the
 * address list (onchain quotes never become 'complete'). Plain records only:
 * no SDK types leave this module.
 */

import { normalizeMintUrl, type Manager, type MintOperation, type MintQuote } from '@cashu/coco-core'
import { flattenSdkAmount } from '@/core/domain/amount'
import { ensureMintTrusted } from './cashu-backend'
import { getCocoManager } from './coco-sdk'
import { cocoLogger as logger } from './logger'

const REFRESH_CONCURRENCY = 4

export interface OnchainQuoteRecord {
  quoteId: string
  mintUrl: string
  request: string
  /** SDK's last observation time on the persistent repo, not the creation time. */
  createdAt: number
  /** Milliseconds; null = no expiry. */
  expiry: number | null
  amountPaid: number
  amountIssued: number
}

export interface OnchainClaimRecord {
  /** Operation id — stable per claim, the only dedupe key. */
  operationId: string
  quoteId: string
  mintUrl: string
  request: string
  amount: number
  completedAt: number
}

/**
 * A mint-info read can fail transiently; callers treat false as "unsupported".
 */
export async function isOnchainReceiveSupported(mintUrl: string): Promise<boolean> {
  try {
    const manager = await getCocoManager()
    const capability = await manager.mint.checkPaymentMethodCapability({
      mintUrl: normalizeMintUrl(mintUrl),
      operation: 'mint',
      method: 'onchain',
      unit: 'sat',
    })
    return capability.supported === true
  } catch (error) {
    logger.warn('[CashuOnchainDeposit] Could not read the mint capability:', error)
    return false
  }
}

export async function createOnchainQuote(mintUrl: string): Promise<OnchainQuoteRecord> {
  const manager = await getCocoManager()
  const normalizedMintUrl = normalizeMintUrl(mintUrl)
  await ensureMintTrusted(manager, normalizedMintUrl)
  const quote = await manager.quotes.mint.create({ mintUrl: normalizedMintUrl, method: 'onchain' })
  return toQuoteRecord(quote)
}

export async function listOnchainQuotes(
  mintUrl: string,
  opts: { refresh: boolean },
): Promise<OnchainQuoteRecord[]> {
  const manager = await getCocoManager()
  const normalizedMintUrl = normalizeMintUrl(mintUrl)
  const records = (await pendingOnchainQuotesOf(manager, normalizedMintUrl)).map(toQuoteRecord)
  if (!opts.refresh) return records

  return mapWithConcurrency(records, REFRESH_CONCURRENCY, async (record) => {
    // A fully claimed address is never handed out again, and the SDK scheduler plus
    // listClaims cover later deposits, so refreshing it is wasted work.
    if (record.amountPaid > 0 && record.amountPaid === record.amountIssued) return record
    // An expired quote with nothing paid can never receive; coco never drops it from
    // listPending, so refreshing it forever is wasted network work.
    if (record.amountPaid === 0 && record.expiry !== null && record.expiry <= Date.now()) {
      return record
    }
    try {
      const refreshed = await manager.quotes.mint.refresh({
        mintUrl: normalizedMintUrl,
        quoteId: record.quoteId,
      })
      return toQuoteRecord(refreshed)
    } catch (error) {
      // Keep the local record: a refresh failure must not hide the address.
      logger.warn(`[CashuOnchainDeposit] Refresh of quote ${record.quoteId} failed:`, error)
      return record
    }
  })
}

export async function claimOnchainQuote(
  mintUrl: string,
  quoteId: string,
): Promise<OnchainClaimRecord[]> {
  const manager = await getCocoManager()
  const normalizedMintUrl = normalizeMintUrl(mintUrl)
  // Claimability must come from the refreshed quote; asking for more than that
  // leaves an orphan pending op.
  const quote = await manager.quotes.mint.refresh({ mintUrl: normalizedMintUrl, quoteId })
  const operations = await manager.ops.mint.listByQuote({ mintUrl: normalizedMintUrl, quoteId })
  // In-flight siblings will be issued by their own execution; claiming them again
  // would prepare a second op for the same funds.
  const inFlight = operations
    .filter((op) => op.state === 'init' || op.state === 'pending' || op.state === 'executing')
    .reduce((sum, op) => sum + flattenSdkAmount(op.amount), 0)
  const claimable =
    flattenSdkAmount(quote.amountPaid) - flattenSdkAmount(quote.amountIssued) - inFlight
  if (claimable <= 0) return []

  const operation = await manager.ops.mint.prepare({
    quote: { mintUrl: normalizedMintUrl, quoteId, method: 'onchain' },
    amount: claimable,
  })
  const executed = await manager.ops.mint.execute(operation)
  requireFinalized(executed, quoteId)
  return [toClaimRecord(executed)]
}

export async function listOnchainClaims(mintUrl: string): Promise<OnchainClaimRecord[]> {
  const manager = await getCocoManager()
  const normalizedMintUrl = normalizeMintUrl(mintUrl)
  const quotes = await pendingOnchainQuotesOf(manager, normalizedMintUrl)

  const claims: OnchainClaimRecord[] = []
  for (const quote of quotes) {
    const operations = await manager.ops.mint.listByQuote({
      mintUrl: normalizedMintUrl,
      quoteId: quote.quoteId,
    })
    for (const operation of operations) {
      if (operation.method === 'onchain' && operation.state === 'finalized') {
        claims.push(toClaimRecord(operation))
      }
    }
  }
  return claims
}

export function onOnchainClaimed(handler: (claim: OnchainClaimRecord) => void): () => void {
  let unsubscribe: (() => void) | null = null
  let cancelled = false

  getCocoManager()
    .then((manager) => {
      if (cancelled) return
      unsubscribe = manager.on('mint-op:finalized', (event) => {
        const operation = event.operation
        if (operation.method === 'onchain' && operation.state === 'finalized') {
          handler(toClaimRecord(operation))
        }
      })
    })
    .catch((error) => console.warn('[Onchain] coco manager unavailable for deposit claims:', error))

  return () => {
    cancelled = true
    unsubscribe?.()
  }
}

// ─── helpers ───

/** listPending includes quotes of mints the app no longer trusts; keep only this mint's. */
async function pendingOnchainQuotesOf(manager: Manager, mintUrl: string): Promise<MintQuote[]> {
  const quotes = await manager.quotes.mint.listPending({ method: 'onchain' })
  return quotes.filter((quote) => normalizeMintUrl(quote.mintUrl) === mintUrl)
}

/** Runs `fn` over all items with a bounded number of concurrent calls, preserving order. */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

function requireFinalized(operation: MintOperation, quoteId: string): void {
  if (operation.state !== 'finalized') {
    // execute() returns the latest op instead of throwing when nothing was issued.
    throw new Error(`Mint quote ${quoteId} was not finalized (operation state: ${operation.state})`)
  }
  if (operation.error) {
    throw new Error(`Mint quote ${quoteId} was finalized with an error: ${operation.error}`)
  }
}

function toQuoteRecord(quote: MintQuote): OnchainQuoteRecord {
  return {
    quoteId: quote.quoteId,
    mintUrl: normalizeMintUrl(quote.mintUrl),
    request: quote.request,
    createdAt: quote.createdAt,
    // The protocol reports expiry in seconds; records use milliseconds.
    expiry: quote.expiry == null ? null : quote.expiry * 1000,
    amountPaid: flattenSdkAmount(quote.amountPaid),
    amountIssued: flattenSdkAmount(quote.amountIssued),
  }
}

function toClaimRecord(operation: MintOperation): OnchainClaimRecord {
  if (operation.state !== 'finalized') {
    throw new Error(`Mint operation ${operation.id} is not finalized`)
  }
  return {
    operationId: operation.id,
    quoteId: operation.quoteId,
    mintUrl: normalizeMintUrl(operation.mintUrl),
    request: operation.request,
    amount: flattenSdkAmount(operation.amount),
    completedAt: operation.updatedAt,
  }
}
