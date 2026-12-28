import type { ValidatedCashuRequest } from '@/core/domain/input-types'
import { isSameMintUrl } from '@/core/domain/mint-url'
import { findCommonMints } from '@/core/domain/routing'
import type { AddressResolverUseCase, DirectTokenInfo } from '@/core/ports/driving/address-resolver.usecase'
import type {
  NostrDirectPaymentResolution,
  NostrDirectPaymentUseCase,
} from '@/core/ports/driving/nostr-direct-payment.usecase'

export class NostrDirectPaymentService implements NostrDirectPaymentUseCase {
  constructor(private readonly addressResolver: AddressResolverUseCase) {}

  async resolve(params: {
    address: string
    ownMintUrls: string[]
    selectedMintUrl?: string | null
  }): Promise<NostrDirectPaymentResolution> {
    const address = params.address.trim()
    const result = await this.addressResolver.resolve(address)
    const directToken = result.capabilities.directToken

    if (!directToken) return { status: 'no-info' }

    return this.evaluate({
      address,
      pubkey: result.pubkey || address,
      directToken,
      ownMintUrls: params.ownMintUrls,
      selectedMintUrl: params.selectedMintUrl,
    })
  }

  resolveWithInfo(params: {
    address: string
    pubkey: string
    directToken: DirectTokenInfo
    ownMintUrls: string[]
    selectedMintUrl?: string | null
  }): NostrDirectPaymentResolution {
    return this.evaluate(params)
  }

  private evaluate(params: {
    address: string
    pubkey: string
    directToken: DirectTokenInfo
    ownMintUrls: string[]
    selectedMintUrl?: string | null
  }): NostrDirectPaymentResolution {
    const { address, pubkey, directToken } = params

    if (!directToken.dmRelays || directToken.dmRelays.length === 0) {
      return { status: 'no-relay' }
    }

    // A mint the recipient is known to take is preferred. With none (a stranger who publishes no
    // mints, or mints I do not use) I send from one of my own mints and they check the token on arrival.
    const sharedMintUrls = findCommonMints(params.ownMintUrls, directToken.mints)
    const knownShared = sharedMintUrls.length > 0
    const commonMintUrls = knownShared ? sharedMintUrls : params.ownMintUrls
    if (commonMintUrls.length === 0) return { status: 'no-info' }

    const validatedData: ValidatedCashuRequest = {
      type: 'cashu-request',
      request: address,
      parsed: {
        id: `direct-${crypto.randomUUID()}`,
        unit: 'sat',
        mints: knownShared ? directToken.mints : [],
        transports: [{ type: 'nostr', target: pubkey }],
        hasNostrTransport: true,
        nostrTarget: pubkey,
        hasPostTransport: false,
        p2pkPubkey: directToken.p2pkPubkey,
        // Always true: the send screens recognise a direct recipient by it. With no mints listed the
        // route is the own-mint token whatever its value.
        sameMintOnly: true,
      },
    }

    if (params.selectedMintUrl && containsMint(commonMintUrls, params.selectedMintUrl)) {
      return {
        status: 'ready',
        validatedData,
        commonMintUrls,
        selectedMintUrl: params.selectedMintUrl,
      }
    }

    return {
      status: 'needs-mint-selection',
      validatedData,
      commonMintUrls,
    }
  }
}

function containsMint(mints: string[], mintUrl: string): boolean {
  return mints.some((mint) => isSameMintUrl(mint, mintUrl))
}
