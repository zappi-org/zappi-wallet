import type { OnchainSendQuote } from '@/core/ports/driven/onchain-send-gateway.port'

export interface OnchainSendQuoteResult {
  quote: OnchainSendQuote
  recommendedFeeId: number
}

export interface OnchainSendUseCase {
  isSupported(accountId: string): Promise<boolean>
  quote(params: {
    accountId: string
    address: string
    amountSats: number
    targetBlocks?: number
  }): Promise<OnchainSendQuoteResult>
  /** Starts the transfer for a previously returned quote. feeId must be one of quote.feeOptions[].id. */
  send(params: {
    quote: OnchainSendQuote
    feeId: number
    memo?: string
  }): Promise<{ transferId: string; txId: string }>
}
