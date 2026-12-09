import type { OnchainDepositAddress } from '@/core/domain/onchain-deposit'

export interface OnchainReceiveOptions {
  amountSats?: number
  label?: string
  message?: string
}

export interface OnchainReceiveAddress {
  address: OnchainDepositAddress
  uri: string
}

export interface OnchainReceiveUseCase {
  /** Reuse an unused unexpired address else create one (policy a). amountSats/label/message only shape the BIP21 uri. */
  getDepositAddress(
    accountId: string,
    opts?: OnchainReceiveOptions,
  ): Promise<OnchainReceiveAddress>
  /** Records claims the backend already knows (backfill) plus anything claimable, then returns the number of NEW claims recorded. */
  sync(accountId: string): Promise<number>
  isSupported(accountId: string): Promise<boolean>
  /** Start recording claims reported by the gateway; returns stop function. Idempotent: a second call without stop returns the same stop function and does not double-subscribe. */
  start(): () => void
}
