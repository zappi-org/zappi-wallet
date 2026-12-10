import type { OnchainFeeOption } from '@/core/domain/onchain-fee'

/** One pending onchain payment quote from the backend. */
export interface OnchainSendQuote {
  /** Opaque backend quote id. */
  id: string
  accountId: string
  /** Canonical bitcoin address. */
  address: string
  /** Integer sats, > 0. */
  amountSats: number
  /** Non-empty; id = backend fee index, fee in sats. */
  feeOptions: readonly OnchainFeeOption[]
  /** ms epoch; null = never expires. */
  expiresAt: number | null
}

/** Driven port: quoting an onchain payment. Execution goes through the transfer lifecycle operator. */
export interface OnchainSendGateway {
  isSupported(accountId: string): Promise<boolean>
  quote(params: { accountId: string; address: string; amountSats: number }): Promise<OnchainSendQuote>
}
