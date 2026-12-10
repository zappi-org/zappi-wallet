import type { Amount } from './amount'
import type { Transaction } from './transaction'

/**
 * Onchain deposit domain — pure address/claim rules.
 *
 * Each address record is kept locally (id, address, createdAt) so a future
 * protocol-side lookup can fill in amounts. Limit: wiping local data loses the
 * address<->record mapping (there is no backup in this scope).
 */

export interface OnchainDepositAddress {
  readonly id: string
  readonly accountId: string
  /** Bare canonical address (never a URI or a request string with query params). */
  readonly address: string
  readonly createdAt: number
  readonly expiresAt: number | null
  readonly receivedSats: bigint
  readonly claimedSats: bigint
}

/** One completed claim of funds received on a deposit address. */
export interface OnchainDepositClaim {
  /** Stable per claim (backend operation id); the ONLY dedupe key across deliveries. */
  depositId: string
  addressId: string
  accountId: string
  address: string
  amount: Amount
  completedAt: number
}

export function claimableSats(address: OnchainDepositAddress): bigint {
  const owed = address.receivedSats - address.claimedSats
  return owed > 0n ? owed : 0n
}

export function isAddressUsed(address: OnchainDepositAddress): boolean {
  return address.receivedSats > 0n
}

export function isAddressExpired(address: OnchainDepositAddress, now: number): boolean {
  return address.expiresAt !== null && address.expiresAt <= now
}

/** Minimum remaining validity for reuse: a payment needs time to confirm after the QR is shown. */
export const ONCHAIN_ADDRESS_MIN_REMAINING_MS = 60 * 60 * 1000

/**
 * Policy: reuse an UNUSED address that stays valid well past a confirmation (oldest
 * first) before creating a new one. A used address is never reused, even when
 * unexpired — privacy rule.
 */
export function pickReusableAddress(
  list: readonly OnchainDepositAddress[],
  accountId: string,
  now: number,
): OnchainDepositAddress | undefined {
  let best: OnchainDepositAddress | undefined
  for (const address of list) {
    if (address.accountId !== accountId) continue
    if (isAddressUsed(address)) continue
    if (
      address.expiresAt !== null &&
      address.expiresAt - now < ONCHAIN_ADDRESS_MIN_REMAINING_MS
    ) {
      continue
    }
    if (
      !best ||
      address.createdAt < best.createdAt ||
      (address.createdAt === best.createdAt && address.id < best.id)
    ) {
      best = address
    }
  }
  return best
}

export function onchainDepositTxId(depositId: string): string {
  return `onchain-deposit:${depositId}`
}

export function buildOnchainDepositTransaction(deposit: {
  depositId: string
  accountId: string
  address: string
  addressId: string
  amount: Amount
  completedAt: number
}): Transaction {
  if (deposit.amount.unit !== 'sat' || deposit.amount.value <= 0n) {
    throw new RangeError(`Invalid onchain deposit amount: ${deposit.amount.value} ${deposit.amount.unit}`)
  }
  return {
    id: onchainDepositTxId(deposit.depositId),
    direction: 'receive',
    method: 'onchain',
    protocol: 'onchain',
    status: 'settled',
    createdAt: deposit.completedAt,
    completedAt: deposit.completedAt,
    amount: deposit.amount,
    accountId: deposit.accountId,
    metadata: { address: deposit.address, addressId: deposit.addressId },
  }
}
