import type { OnchainDepositAddress, OnchainDepositClaim } from '@/core/domain/onchain-deposit'

/**
 * Driven port: the backend that hands out onchain deposit addresses and reports claims.
 *
 * `OnchainDepositAddress.address` is always the bare canonical address — never a URI,
 * never a request string with query params. Addresses are read from records the backend
 * already persists: there is no separate address store. `createdAt` is the backend's last
 * observation time, not the creation time.
 *
 * The backend's quote list may include quotes of mints the app no longer trusts; callers
 * rely on `isSupported` for support/unknown-mint handling.
 */
export interface OnchainDepositGateway {
  /** True when the account can receive onchain deposits. */
  isSupported(accountId: string): Promise<boolean>
  /** Creates a NEW deposit address. */
  createAddress(accountId: string): Promise<OnchainDepositAddress>
  /** Known addresses of the account (local records), with amounts refreshed from the backend when `refresh` is true. */
  listAddresses(accountId: string, opts?: { refresh?: boolean }): Promise<OnchainDepositAddress[]>
  /** Converts whatever is claimable on an address into balance. Returns one record per resulting claim (empty when nothing to claim). */
  claim(addressId: string, accountId: string): Promise<OnchainDepositClaim[]>
  /**
   * Every completed claim the backend knows for the account — the recovery/backfill
   * path (an app closed during a deposit still records it).
   */
  listClaims(accountId: string): Promise<OnchainDepositClaim[]>
  /**
   * Called once per completed claim; returns an unsubscribe function.
   *
   * `OnchainDepositClaim.depositId` is stable per claim (the backend operation id,
   * the same value on every delivery) and is the ONLY dedupe key.
   */
  onClaimed(handler: (claim: OnchainDepositClaim) => void): () => void
}
