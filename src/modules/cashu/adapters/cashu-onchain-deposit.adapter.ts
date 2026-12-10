/**
 * CashuOnchainDepositAdapter — OnchainDepositGateway over the cashu onchain backend.
 *
 * Takes its backend via DI so this file imports no SDK. One onchain quote = one
 * deposit address; the address list is read from the quote records the backend
 * already persists (no separate address store). `createdAt` is the SDK's last
 * observation time, not the creation time — never show it as such.
 */

import type {
  OnchainDepositGateway,
} from '@/core/ports/driven/onchain-deposit-gateway.port'
import type {
  OnchainDepositAddress,
  OnchainDepositClaim,
} from '@/core/domain/onchain-deposit'
import { sat } from '@/core/domain/amount'
import { parseBip21 } from '@/core/domain/bip21'
import {
  parseBitcoinAddress,
  type BitcoinAddressDeps,
  type BitcoinNetwork,
} from '@/core/domain/bitcoin-address'
import { OnchainDepositAddressInvalidError } from '@/core/errors'
import type {
  OnchainClaimRecord,
  OnchainQuoteRecord,
} from '../internal/cashu-onchain-deposit'

// ─── Backend interface (for DI) ───

export interface OnchainDepositBackend {
  isOnchainReceiveSupported(mintUrl: string): Promise<boolean>
  createOnchainQuote(mintUrl: string): Promise<OnchainQuoteRecord>
  listOnchainQuotes(mintUrl: string, opts: { refresh: boolean }): Promise<OnchainQuoteRecord[]>
  claimOnchainQuote(mintUrl: string, quoteId: string): Promise<OnchainClaimRecord[]>
  listOnchainClaims(mintUrl: string): Promise<OnchainClaimRecord[]>
  onOnchainClaimed(handler: (claim: OnchainClaimRecord) => void): () => void
}

export interface CashuOnchainDepositAdapterDeps {
  sha256: BitcoinAddressDeps['sha256']
  allowedNetworks: readonly BitcoinNetwork[]
  /** Maps the backend's mint url to the app's account key (identity when absent). */
  resolveAccountId?: (mintUrl: string) => string
}

// ─── Adapter ───

export class CashuOnchainDepositAdapter implements OnchainDepositGateway {
  private readonly warnedQuoteIds = new Set<string>()

  constructor(
    private readonly backend: OnchainDepositBackend,
    private readonly deps: CashuOnchainDepositAdapterDeps,
  ) {}

  isSupported(accountId: string): Promise<boolean> {
    return this.backend.isOnchainReceiveSupported(accountId)
  }

  async createAddress(accountId: string): Promise<OnchainDepositAddress> {
    const existing = await this.backend.listOnchainQuotes(accountId, { refresh: false })
    // Coco cannot delete quotes: a quote with an unusable address must block creation,
    // otherwise every attempt mints another dead quote (the SDK claims funds paid to
    // it, but this adapter drops those claims).
    for (const quote of existing) {
      if (!this.canonicalAddress(quote.request)) throw new OnchainDepositAddressInvalidError()
    }

    const created = await this.backend.createOnchainQuote(accountId)
    const address = this.canonicalAddress(created.request)
    if (!address || !isSafeAmount(created)) {
      // The message must not leak the address.
      throw new OnchainDepositAddressInvalidError()
    }
    return toDepositAddress(created, address, accountId)
  }

  async listAddresses(
    accountId: string,
    opts?: { refresh?: boolean },
  ): Promise<OnchainDepositAddress[]> {
    const quotes = await this.backend.listOnchainQuotes(accountId, {
      refresh: opts?.refresh ?? false,
    })
    const addresses: OnchainDepositAddress[] = []
    for (const quote of quotes) {
      const address = this.addressForQuote(quote, accountId)
      if (address) addresses.push(address)
    }
    return addresses
  }

  async claim(addressId: string, accountId: string): Promise<OnchainDepositClaim[]> {
    const quotes = await this.backend.listOnchainQuotes(accountId, { refresh: false })
    const quote = quotes.find((candidate) => candidate.quoteId === addressId)
    // Unknown, skipped or unreadable-amount address: nothing to claim.
    if (!quote || !isSafeAmount(quote)) return []
    const address = this.canonicalAddress(quote.request)
    if (!address) return []

    const claims = await this.backend.claimOnchainQuote(accountId, addressId)
    return claims.map((claim) => toDepositClaim(claim, address, quote.quoteId, accountId))
  }

  async listClaims(accountId: string): Promise<OnchainDepositClaim[]> {
    const addressesByQuote = await this.addressesByQuote(accountId)
    const claims = await this.backend.listOnchainClaims(accountId)
    const result: OnchainDepositClaim[] = []
    for (const claim of claims) {
      const address = addressesByQuote.get(claim.quoteId)
      // Claims of an unknown/skipped quote are dropped.
      if (address) result.push(toDepositClaim(claim, address, claim.quoteId, accountId))
    }
    return result
  }

  onClaimed(handler: (claim: OnchainDepositClaim) => void): () => void {
    return this.backend.onOnchainClaimed((claim) => {
      void this.mapClaim(claim)
        .then((mapped) => {
          if (mapped) handler(mapped)
        })
        .catch((error) => console.warn('[Onchain] failed to record deposit claim', error))
    })
  }

  /** Canonical address per known quote id; warns once per unusable quote. */
  private async addressesByQuote(accountId: string): Promise<Map<string, string>> {
    const quotes = await this.backend.listOnchainQuotes(accountId, { refresh: false })
    const addresses = new Map<string, string>()
    for (const quote of quotes) {
      const address = this.addressForQuote(quote, accountId)
      if (address) addresses.set(quote.quoteId, address.address)
    }
    return addresses
  }

  private async mapClaim(claim: OnchainClaimRecord): Promise<OnchainDepositClaim | undefined> {
    const addressesByQuote = await this.addressesByQuote(claim.mintUrl)
    const address = addressesByQuote.get(claim.quoteId)
    if (!address) return undefined
    // No caller accountId here: resolve the backend's mint url to the app account key.
    const accountId = this.deps.resolveAccountId?.(claim.mintUrl) ?? claim.mintUrl
    return toDepositClaim(claim, address, claim.quoteId, accountId)
  }

  /** Warn-once wrapper for list paths: an unusable quote is skipped, never thrown. */
  private addressForQuote(
    quote: OnchainQuoteRecord,
    accountId: string,
  ): OnchainDepositAddress | undefined {
    const address = this.canonicalAddress(quote.request)
    if (!address || !isSafeAmount(quote)) {
      if (!this.warnedQuoteIds.has(quote.quoteId)) {
        this.warnedQuoteIds.add(quote.quoteId)
        console.warn(`Skipping onchain deposit quote ${quote.quoteId}: unusable record`)
      }
      return undefined
    }
    return toDepositAddress(quote, address, accountId)
  }

  /** Canonical address of a request, which may be a bare address or a bitcoin: URI. */
  private canonicalAddress(request: string): string | undefined {
    const parsed = parseBip21(request)
    const candidate = parsed.ok ? parsed.value.address : request.trim()
    const address = parseBitcoinAddress(candidate, this.deps, {
      allowedNetworks: this.deps.allowedNetworks,
    })
    return address.ok ? address.value.address : undefined
  }
}

function isSafeAmount(quote: OnchainQuoteRecord): boolean {
  return Number.isSafeInteger(quote.amountPaid) && Number.isSafeInteger(quote.amountIssued)
}

/** The caller's accountId is echoed: coco's mint url notation may differ from the app key. */
function toDepositAddress(
  quote: OnchainQuoteRecord,
  address: string,
  accountId: string,
): OnchainDepositAddress {
  return {
    id: quote.quoteId,
    accountId,
    address,
    createdAt: quote.createdAt,
    expiresAt: quote.expiry,
    receivedSats: BigInt(quote.amountPaid),
    claimedSats: BigInt(quote.amountIssued),
  }
}

function toDepositClaim(
  claim: OnchainClaimRecord,
  address: string,
  addressId: string,
  accountId: string,
): OnchainDepositClaim {
  return {
    depositId: claim.operationId,
    addressId,
    accountId,
    address,
    amount: sat(claim.amount),
    completedAt: claim.completedAt,
  }
}
