import { InvoiceExpiredError, LnurlParseError } from '@/core/errors/lightning'
import { UnrecognizedInputError } from '@/core/errors/payment.errors'
import type { InputParserUseCase } from '@/core/ports/driving/input-parser.usecase'
import type { TokenCodec, CashuTokenInspection } from '@/core/ports/driven/token-codec.port'
import type { LnurlGateway } from '@/core/ports/driven/lnurl-gateway.port'
import type { AddressResolverUseCase } from '@/core/ports/driving/address-resolver.usecase'
import type {
  InputType,
  ValidatedData,
  ParsedCashuRequest,
} from '@/core/domain/input-types'
import { isNostrDirectAddress } from '@/core/domain/nostr-address'
import { parseBip21 } from '@/core/domain/bip21'
import { parseBitcoinAddress, type BitcoinNetwork } from '@/core/domain/bitcoin-address'
import type { OnchainInput } from '@/core/domain/input-types'

export class InputParserService implements InputParserUseCase {
  constructor(
    private readonly codec: TokenCodec,
    private readonly lnurl: LnurlGateway,
    private readonly addressResolver: AddressResolverUseCase,
    private readonly onchain?: {
      sha256: (data: Uint8Array) => Uint8Array
      allowedNetworks: readonly BitcoinNetwork[]
    },
  ) {}

  detectAndClassify(raw: string): InputType {
    const trimmed = raw.trim().replace(/^lightning:/i, '')

    // Bitcoin URI with possible cashu/lightning params
    const uriResult = this.codec.parseBitcoinUri(trimmed)
    if (uriResult) {
      if (uriResult.cashuRequest) {
        return {
          type: 'cashu-request',
          request: uriResult.cashuRequest,
          lightningInvoice: uriResult.lightning,
        }
      }
      if (uriResult.lightning) {
        try {
          const decoded = this.codec.decodeBolt11(uriResult.lightning)
          return {
            type: 'bolt11',
            invoice: uriResult.lightning,
            amountSats: decoded.amountSats,
            description: decoded.description,
            isExpired: decoded.isExpired,
            expiry: decoded.expiry,
            paymentHash: decoded.paymentHash,
          }
        } catch {
          // Fall through
        }
      }
    }

    // Bolt11
    if (this.codec.isBolt11(trimmed)) {
      try {
        const decoded = this.codec.decodeBolt11(trimmed)
        return {
          type: 'bolt11',
          invoice: trimmed,
          amountSats: decoded.amountSats,
          description: decoded.description,
          isExpired: decoded.isExpired,
          expiry: decoded.expiry,
          paymentHash: decoded.paymentHash,
        }
      } catch {
        return { type: 'unknown', input: trimmed }
      }
    }

    // Cashu token
    if (this.codec.isCashuToken(trimmed)) {
      try {
        const info = this.codec.inspectCashuToken(trimmed)
        return {
          type: 'cashu-token',
          token: trimmed,
          amount: info.amount,
          mintUrl: info.mint,
          memo: info.memo,
        }
      } catch (error) {
        console.error('[InputParser] Failed to parse Cashu token:', error)
        return { type: 'unknown', input: trimmed }
      }
    }

    // Cashu request (NUT-18)
    if (trimmed.toLowerCase().startsWith('creq')) {
      return { type: 'cashu-request', request: trimmed }
    }

    // Nostr direct (npub / nprofile)
    if (isNostrDirectAddress(trimmed)) {
      return { type: 'nostr-direct', address: trimmed }
    }

    // Email address
    if (this.codec.isLightningAddress(trimmed)) {
      return { type: 'email-address', address: trimmed }
    }

    // LNURL
    if (trimmed.toLowerCase().startsWith('lnurl')) {
      return { type: 'lnurl', lnurl: trimmed }
    }

    // Onchain: a bare bitcoin address or a bitcoin: URI whose address parses.
    const onchain = this.classifyOnchain(trimmed)
    if (onchain) return onchain

    // Amount (pure number)
    const num = Number(trimmed)
    if (!isNaN(num) && num > 0 && Number.isInteger(num)) {
      return { type: 'amount', amount: num }
    }

    return { type: 'unknown', input: trimmed }
  }

  async validateAsync(input: InputType): Promise<ValidatedData> {
    switch (input.type) {
      case 'bolt11':
        // Expiry is computed at detection but must be enforced here: an expired
        // invoice that validates as payable dies silently later (balance gate
        // toast or an unquotable melt), never naming the real reason.
        if (input.isExpired) throw new InvoiceExpiredError()
        return {
          type: 'bolt11',
          invoice: input.invoice,
          amountSats: input.amountSats,
          description: input.description,
          expiry: input.expiry,
          paymentHash: input.paymentHash,
        }

      case 'email-address': {
        const result = await this.addressResolver.resolve(input.address)
        return {
          type: 'email-address',
          address: input.address,
          lnurlParams: result.capabilities.lnurl,
          nutzapInfo: result.capabilities.directToken && result.pubkey
            ? {
                pubkey: result.pubkey,
                mints: result.capabilities.directToken.mints,
                p2pkPubkey: result.capabilities.directToken.p2pkPubkey,
                dmRelays: result.capabilities.directToken.dmRelays,
              }
            : undefined,
        }
      }

      case 'lnurl': {
        const response = await this.lnurl.fetchLnurl(input.lnurl)
        if (response.tag === 'payRequest') {
          return {
            type: 'lnurl-pay',
            lnurl: input.lnurl,
            params: response,
          }
        }
        if (response.tag === 'withdrawRequest') {
          return {
            type: 'lnurl-withdraw',
            lnurl: input.lnurl,
            params: response,
          }
        }
        throw new LnurlParseError(`Unsupported LNURL tag: ${(response as { tag: string }).tag}`)
      }

      case 'cashu-token':
        return {
          type: 'cashu-token',
          token: input.token,
          amount: input.amount,
          mintUrl: input.mintUrl,
          memo: input.memo,
        }

      case 'cashu-request': {
        const parsed = this.decodeCashuRequest(input.request, input.lightningInvoice)
        return {
          type: 'cashu-request',
          request: input.request,
          parsed,
        }
      }

      case 'nostr-direct':
        return { type: 'nostr-direct', address: input.address }

      case 'onchain':
        return {
          type: 'onchain',
          address: input.address,
          network: input.network,
          ...(input.amountSats !== undefined && { amountSats: input.amountSats }),
          ...(input.label !== undefined && { label: input.label }),
          ...(input.message !== undefined && { message: input.message }),
        }

      case 'amount':
        return { type: 'amount', amount: input.amount }

      default:
        throw new UnrecognizedInputError(`Cannot validate input type: ${(input as { type: string }).type}`)
    }
  }

  private classifyOnchain(input: string): OnchainInput | undefined {
    if (!this.onchain) return undefined

    let candidate = input
    let amountSats: number | undefined
    let label: string | undefined
    let message: string | undefined
    if (input.slice(0, 8).toLowerCase() === 'bitcoin:') {
      const uri = parseBip21(input)
      if (!uri.ok) return undefined
      candidate = uri.value.address
      amountSats = uri.value.amountSats
      label = uri.value.label
      message = uri.value.message
    }

    const address = parseBitcoinAddress(candidate, this.onchain, {
      allowedNetworks: this.onchain.allowedNetworks,
    })
    if (!address.ok) return undefined

    return {
      type: 'onchain',
      address: address.value.address,
      network: address.value.network,
      ...(amountSats !== undefined && { amountSats }),
      ...(label !== undefined && { label }),
      ...(message !== undefined && { message }),
    }
  }

  inspectCashuToken(token: string): CashuTokenInspection {
    return this.codec.inspectCashuToken(token)
  }

  isBolt11(input: string): boolean {
    return this.codec.isBolt11(input)
  }

  isLightningAddress(input: string): boolean {
    return this.codec.isLightningAddress(input)
  }

  parseBitcoinUri(uri: string): { address?: string; amount?: number; lightning?: string; cashuRequest?: string } | null {
    return this.codec.parseBitcoinUri(uri)
  }

  decodeCashuRequest(input: string, lightningInvoice?: string): ParsedCashuRequest {
    const parsed = this.codec.decodePaymentRequest(input)
    if (lightningInvoice) {
      return { ...parsed, lightningInvoice }
    }
    return parsed
  }
}
