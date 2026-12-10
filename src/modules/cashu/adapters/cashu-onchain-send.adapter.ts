/**
 * CashuOnchainSendGateway — OnchainSendGateway over the cashu onchain send backend.
 *
 * Takes its backend via DI so this file imports no SDK. Defence in depth: the
 * service already validated address/amount, but nothing is sent to a backend
 * for an address this build cannot pay or an amount the mint cannot accept.
 */

import type { OnchainSendGateway, OnchainSendQuote } from '@/core/ports/driven/onchain-send-gateway.port'
import { parseBitcoinAddress, type BitcoinAddressDeps, type BitcoinNetwork } from '@/core/domain/bitcoin-address'
import { OnchainSendInvalidRequestError, OnchainSendUnsupportedError } from '@/core/errors'
import type { OnchainMeltQuoteRecord, OnchainSendSupport } from '../internal/cashu-onchain-send'

export interface OnchainSendBackend {
  getOnchainSendSupport(mintUrl: string): Promise<OnchainSendSupport>
  createOnchainMeltQuote(mintUrl: string, address: string, amountSats: number): Promise<OnchainMeltQuoteRecord>
}

export interface CashuOnchainSendGatewayDeps {
  sha256: BitcoinAddressDeps['sha256']
  allowedNetworks: readonly BitcoinNetwork[]
}

export class CashuOnchainSendGateway implements OnchainSendGateway {
  constructor(
    private readonly backend: OnchainSendBackend,
    private readonly deps: CashuOnchainSendGatewayDeps,
  ) {}

  async isSupported(accountId: string): Promise<boolean> {
    return (await this.backend.getOnchainSendSupport(accountId)).supported
  }

  async quote(params: {
    accountId: string
    address: string
    amountSats: number
  }): Promise<OnchainSendQuote> {
    const parsed = parseBitcoinAddress(params.address, this.deps, {
      allowedNetworks: this.deps.allowedNetworks,
    })
    if (!parsed.ok) {
      // The message must not leak the address.
      throw new OnchainSendInvalidRequestError('Unsupported onchain send address')
    }
    const address = parsed.value.address

    const support = await this.backend.getOnchainSendSupport(params.accountId)
    if (!support.supported) throw new OnchainSendUnsupportedError()
    const { minSats, maxSats } = support
    if ((minSats !== null && params.amountSats < minSats) || (maxSats !== null && params.amountSats > maxSats)) {
      throw new OnchainSendInvalidRequestError(`Onchain send amount must be ${describeRange(minSats, maxSats)} sats`)
    }

    const record = await this.backend.createOnchainMeltQuote(params.accountId, address, params.amountSats)
    if (record.amountSats !== params.amountSats) {
      // A backend echoing another amount must not decide what the user sends.
      throw new OnchainSendInvalidRequestError('Onchain send quote amount mismatch')
    }
    if (record.feeOptions.length === 0) {
      throw new OnchainSendInvalidRequestError('Onchain send quote has no fee options')
    }
    return {
      id: record.quoteId,
      accountId: params.accountId,
      address,
      amountSats: record.amountSats,
      feeOptions: record.feeOptions.map((option) => ({
        id: option.feeIndex,
        fee: option.feeReserveSats,
        targetBlocks: option.estimatedBlocks,
      })),
      expiresAt: record.expiresAtMs,
    }
  }
}

function describeRange(minSats: number | null, maxSats: number | null): string {
  if (minSats !== null && maxSats !== null) return `between ${minSats} and ${maxSats}`
  if (minSats !== null) return `at least ${minSats}`
  return `at most ${maxSats}`
}
