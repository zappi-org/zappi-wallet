import type {
  OnchainSendQuoteResult,
  OnchainSendUseCase,
} from '@/core/ports/driving/onchain-send.usecase'
import type { OnchainSendGateway, OnchainSendQuote } from '@/core/ports/driven/onchain-send-gateway.port'
import type { TransferIntent } from '@/core/ports/driven/transfer-operator.port'
import type { PendingTransfer } from '@/core/domain/pending-transfer'
import { sat } from '@/core/domain/amount'
import { MAX_AMOUNT_SATS } from '@/core/domain/bip21'
import {
  ONCHAIN_DEFAULT_TARGET_BLOCKS,
  selectOnchainFeeOption,
  type OnchainFeeOption,
} from '@/core/domain/onchain-fee'
import {
  OnchainSendFailedError,
  OnchainSendInvalidRequestError,
  OnchainSendQuoteExpiredError,
  OnchainSendUnsupportedError,
} from '@/core/errors'

export interface OnchainSendServiceDeps {
  gateway: OnchainSendGateway
  transfers: {
    initiateTransfer(intent: TransferIntent, protocol: string): Promise<PendingTransfer>
  }
  newTxId?: () => string
  clock?: () => number
}

export class OnchainSendService implements OnchainSendUseCase {
  private readonly gateway: OnchainSendGateway
  private readonly transfers: OnchainSendServiceDeps['transfers']
  private readonly newTxId: () => string
  private readonly clock: () => number
  /** Quote ids already started (or starting) this session — a second send would double spend. */
  private readonly startedQuoteIds = new Set<string>()

  constructor(deps: OnchainSendServiceDeps) {
    this.gateway = deps.gateway
    this.transfers = deps.transfers
    this.newTxId = deps.newTxId ?? (() => crypto.randomUUID())
    this.clock = deps.clock ?? Date.now
  }

  isSupported(accountId: string): Promise<boolean> {
    return this.gateway.isSupported(accountId)
  }

  async quote(params: {
    accountId: string
    address: string
    amountSats: number
    targetBlocks?: number
  }): Promise<OnchainSendQuoteResult> {
    // Validate before any gateway call: a bad request must not create a backend quote.
    if (
      !Number.isSafeInteger(params.amountSats) ||
      params.amountSats <= 0 ||
      params.amountSats > MAX_AMOUNT_SATS
    ) {
      throw new OnchainSendInvalidRequestError(
        `Invalid onchain send amount: ${params.amountSats} sats`,
      )
    }
    if (params.address.trim() === '') {
      throw new OnchainSendInvalidRequestError('Onchain send address is empty')
    }
    if (!(await this.gateway.isSupported(params.accountId))) {
      throw new OnchainSendUnsupportedError()
    }

    const quote = await this.gateway.quote({
      accountId: params.accountId,
      address: params.address,
      amountSats: params.amountSats,
    })
    if (quote.feeOptions.length === 0) {
      throw new OnchainSendInvalidRequestError('Onchain send quote has no fee options')
    }

    const target = params.targetBlocks ?? ONCHAIN_DEFAULT_TARGET_BLOCKS
    const recommended = selectOnchainFeeOption(quote.feeOptions, target)
    return { quote, recommendedFeeId: recommended?.id ?? lowestFeeId(quote.feeOptions) }
  }

  async send(params: {
    quote: OnchainSendQuote
    feeId: number
    memo?: string
  }): Promise<{ transferId: string; txId: string }> {
    const { quote, feeId, memo } = params
    if (quote.expiresAt !== null && quote.expiresAt <= this.clock()) {
      throw new OnchainSendQuoteExpiredError()
    }
    if (!quote.feeOptions.some((option) => option.id === feeId)) {
      throw new OnchainSendInvalidRequestError(`Unknown onchain fee option: ${feeId}`)
    }
    if (this.startedQuoteIds.has(quote.id)) {
      throw new OnchainSendInvalidRequestError(
        `Onchain send already started for quote ${quote.id}`,
      )
    }
    this.startedQuoteIds.add(quote.id)
    const txId = this.newTxId()

    try {
      const transfer = await this.transfers.initiateTransfer(
        {
          txId,
          accountId: quote.accountId,
          amount: sat(quote.amountSats),
          recipient: quote.address,
          memo,
          displayDestination: quote.address,
          options: { quoteId: quote.id, feeId },
        },
        'onchain',
      )
      if (transfer.phase === 'failed') {
        throw new OnchainSendFailedError(
          `Onchain send failed for quote ${quote.id}`,
          transfer.id,
        )
      }
      return { transferId: transfer.id, txId }
    } catch (error) {
      // Failed/aborted starts may be retried for the same quote; a started one stays blocked.
      this.startedQuoteIds.delete(quote.id)
      throw error
    }
  }
}

function lowestFeeId(options: readonly OnchainFeeOption[]): number {
  return options.reduce((best, option) =>
    option.fee < best.fee || (option.fee === best.fee && option.id < best.id) ? option : best,
  ).id
}
