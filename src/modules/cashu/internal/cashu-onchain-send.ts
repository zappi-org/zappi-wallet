/**
 * CashuOnchainSend — onchain send (melt) backend (Coco SDK access).
 *
 * Melt quote → prepare (reserves proofs) → execute (returns pending, the mint
 * broadcasts asynchronously) → finalized once confirmed. Plain records only:
 * no SDK types leave this module.
 */

import { normalizeMintUrl, type Manager, type MeltOperation } from '@cashu/coco-core'
import { flattenSdkAmount } from '@/core/domain/amount'
import { InsufficientBalanceError, OnchainSendQuoteExpiredError } from '@/core/errors'
import { classifyCashuError } from './classify-error'
import { ensureMintTrusted } from './cashu-backend'
import { getCocoManager } from './coco-sdk'

export interface OnchainSendSupport {
  supported: boolean
  minSats: number | null
  maxSats: number | null
}

export interface OnchainMeltFeeOption {
  feeIndex: number
  feeReserveSats: number
  estimatedBlocks: number
}

export interface OnchainMeltQuoteRecord {
  quoteId: string
  mintUrl: string
  address: string
  amountSats: number
  feeOptions: OnchainMeltFeeOption[]
  expiresAtMs: number | null
}

export interface OnchainMeltOpState {
  state: string
  /** Raw `txid:vout` (the caller splits on ':'). */
  outpoint?: string
  effectiveFeeSats?: number
  error?: string
}

const PREPARED = 'prepared'

/** Melt capability of the mint (no trust check: sending from an untrusted mint is not our call). */
export async function getOnchainSendSupport(mintUrl: string): Promise<OnchainSendSupport> {
  const unsupported: OnchainSendSupport = { supported: false, minSats: null, maxSats: null }
  try {
    const manager = await getCocoManager()
    const capability = await manager.mint.checkPaymentMethodCapability({
      mintUrl: normalizeMintUrl(mintUrl),
      operation: 'melt',
      method: 'onchain',
      unit: 'sat',
    })
    if (capability.supported !== true) return unsupported
    return {
      supported: true,
      minSats: parseLimit(capability.minAmount),
      maxSats: parseLimit(capability.maxAmount),
    }
  } catch (error) {
    // A transient mint-info failure reads as "unsupported" for this attempt.
    console.warn('[Onchain] send capability check failed:', error)
    return unsupported
  }
}

export async function createOnchainMeltQuote(
  mintUrl: string,
  address: string,
  amountSats: number,
): Promise<OnchainMeltQuoteRecord> {
  const manager = await getCocoManager()
  const normalizedMintUrl = normalizeMintUrl(mintUrl)
  // Same guard as the bolt11 melt path (send from a trusted mint only).
  await ensureMintTrusted(manager, normalizedMintUrl)
  const quote = await manager.quotes.melt.create({
    mintUrl: normalizedMintUrl,
    method: 'onchain',
    methodData: { address, amountSats },
  })
  return {
    quoteId: quote.quoteId,
    mintUrl: normalizedMintUrl,
    address: quote.request,
    amountSats: flattenSdkAmount(quote.amount),
    // flattenSdkAmount throws on an unsafe value: never silently drop a fee option.
    feeOptions: quote.fee_options.map((option) => ({
      feeIndex: option.fee_index,
      feeReserveSats: flattenSdkAmount(option.fee_reserve),
      estimatedBlocks: option.estimated_blocks,
    })),
    expiresAtMs: quote.expiry == null ? null : quote.expiry * 1000,
  }
}

export async function prepareOnchainMelt(
  mintUrl: string,
  quoteId: string,
  feeIndex: number,
): Promise<{ operationId: string; feeReserveSats: number; amountSats: number }> {
  const manager = await getCocoManager()
  let operation: MeltOperation
  try {
    operation = await manager.ops.melt.prepare({
      // The method in the quote ref is REQUIRED for onchain quotes.
      quote: { mintUrl: normalizeMintUrl(mintUrl), quoteId, method: 'onchain' },
      feeIndex,
    })
  } catch (error) {
    // The quote can expire between the app-clock check and this call.
    if (error instanceof Error && error.message.includes('quote is expired')) {
      throw new OnchainSendQuoteExpiredError()
    }
    // A proof shortfall must reach the UI as a funds problem, not a raw SDK error.
    const classified = classifyCashuError(error)
    if (classified instanceof InsufficientBalanceError) throw classified
    throw error
  }
  return {
    operationId: operation.id,
    feeReserveSats: flattenSdkAmount(operation.fee_reserve),
    amountSats: flattenSdkAmount(operation.amount),
  }
}

export async function executeOnchainMelt(operationId: string): Promise<OnchainMeltOpState> {
  const manager = await getCocoManager()
  try {
    return await toOpState(manager, await manager.ops.melt.execute(operationId))
  } catch (error) {
    // Never lose a melt that already started: report the persisted state instead.
    // A local read can itself fail (locked DB) — assume started, never failed.
    let operation: MeltOperation | null = null
    try {
      operation = await manager.ops.melt.get(operationId)
    } catch {
      try {
        operation = await manager.ops.melt.get(operationId)
      } catch (readError) {
        console.warn('[Onchain] melt read-back failed, assuming pending:', readError)
        return { state: 'pending' }
      }
    }
    if (operation) {
      if (operation.state === PREPARED) {
        // Execution failed before anything was sent; restore the reserved balance.
        try {
          await cancelOnchainMelt(operationId, 'execute failed', operation)
        } catch (cancelError) {
          // Proofs stay reserved until the startup sweep; the caller needs the original error.
          console.warn('[Onchain] cancel after failed execute failed:', cancelError)
        }
        throw error
      }
      if (operation.state !== 'init') return toOpState(manager, operation)
    }
    throw error
  }
}

export async function getOnchainMeltState(
  operationId: string,
  opts: { refresh: boolean },
): Promise<OnchainMeltOpState> {
  const manager = await getCocoManager()
  const operation = opts.refresh
    ? await manager.ops.melt.refresh(operationId)
    : await manager.ops.melt.get(operationId)
  if (!operation) throw new Error('onchain melt operation not found')
  return toOpState(manager, operation)
}

/** Cancels only a prepared melt (pending/executed melts cannot be taken back). */
export async function cancelOnchainMelt(
  operationId: string,
  reason: string,
  knownOperation?: MeltOperation | null,
): Promise<boolean> {
  const manager = await getCocoManager()
  const operation = knownOperation !== undefined
    ? knownOperation
    : await manager.ops.melt.get(operationId)
  if (!operation || operation.state !== PREPARED) return false
  await manager.ops.melt.cancel(operationId, reason)
  return true
}

// ─── helpers ───

async function toOpState(manager: Manager, operation: MeltOperation): Promise<OnchainMeltOpState> {
  const state = operation.state
  if (state !== 'finalized') {
    return { state, ...(operation.error !== undefined && { error: operation.error }) }
  }

  let outpoint = operation.finalizedData?.outpoint
  if (outpoint === undefined) {
    // Older/finalized-by-recovery ops may only carry the outpoint on the quote.
    const quote = await manager.quotes.melt.get({
      mintUrl: operation.mintUrl,
      quoteId: operation.quoteId,
    })
    outpoint = quote?.method === 'onchain' ? (quote.outpoint ?? undefined) : undefined
  }
  return {
    state,
    ...(outpoint !== undefined && { outpoint }),
    ...(operation.effectiveFee !== undefined && {
      effectiveFeeSats: flattenSdkAmount(operation.effectiveFee),
    }),
    ...(operation.error !== undefined && { error: operation.error }),
  }
}

function parseLimit(value: unknown): number | null {
  // The SDK returns Amount objects (they only stringify to "546"); older shapes were strings.
  const raw =
    typeof value === 'object' && value !== null && 'toNumber' in value && typeof value.toNumber === 'function'
      ? value.toNumber()
      : value
  if (typeof raw === 'string' && raw.trim() === '') return null
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  const parsed = Number(raw)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}
