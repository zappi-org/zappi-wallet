/**
 * AddressResolverService — resolves an address to its payment methods.
 *
 * Takes an email / npub / nprofile / bolt12 address and returns the available
 * payment methods (NutZap, NUT-18, LNURL, etc.).
 */

import { InvalidDestinationError } from '@/core/errors/payment.errors'
import type { ResolvableAddressType } from '@/core/domain/contact'
import type { NostrFilter } from '@/core/domain/nostr'
import type { LnurlPayParams } from '@/core/ports/driven/lnurl-gateway.port'
import type { Nip05Resolver } from '@/core/ports/driven/nip05-resolver.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { FriendCardRepository } from '@/core/ports/driven/friend-card.repository.port'
import type { LnurlGateway } from '@/core/ports/driven/lnurl-gateway.port'
import type { AddressResolverUseCase, PaymentCapabilities, DirectTokenInfo } from '@/core/ports/driving/address-resolver.usecase'
import { npubDecode, nprofileDecode } from '@/core/domain/nostr-address'
import { parseNutZapInfo } from '@/core/domain/nutzap'

// Re-export for backward compatibility
export type { PaymentCapabilities, DirectTokenInfo }

// ─── Service ───

export class AddressResolverService implements AddressResolverUseCase {
  constructor(
    private readonly nip05: Nip05Resolver,
    private readonly nostr: Pick<NostrGateway, 'queryEvents'>,
    private readonly lnurl: Pick<LnurlGateway, 'resolvePay'>,
    /** Cards friends gave me; only a friend has one. */
    private readonly friendCards?: Pick<FriendCardRepository, 'get'>,
    private readonly now: () => number = Date.now,
  ) {}

  async resolve(address: string): Promise<PaymentCapabilities> {
    const type = detectType(address)

    switch (type) {
      case 'nip05':
        return this.resolveNip05(address)
      case 'npub':
        return this.resolveNpub(address)
      case 'nprofile':
        return this.resolveNprofile(address)
      case 'bolt12':
        return { address, type, capabilities: { bolt12: { offer: address } } }
    }
  }

  private async resolveNip05(address: string): Promise<PaymentCapabilities> {
    const nip05Result = await this.nip05.resolve(address)
    if (!nip05Result) {
      return this.resolveNip05LnurlOnly(address)
    }

    const { pubkey, relays } = nip05Result
    const [directToken, lnurl] = await Promise.all([
      this.fetchDirectTokenInfo(pubkey),
      this.resolveLnurl(address),
    ])

    return {
      address,
      type: 'nip05',
      pubkey,
      relays: relays.length > 0 ? relays : undefined,
      capabilities: compact({ directToken, lnurl }),
    }
  }

  private async resolveNip05LnurlOnly(address: string): Promise<PaymentCapabilities> {
    const lnurl = await this.resolveLnurl(address)
    return { address, type: 'nip05', capabilities: compact({ lnurl }) }
  }

  private async resolveNpub(address: string): Promise<PaymentCapabilities> {
    const pubkey = npubDecode(address)
    const directToken = await this.fetchDirectTokenInfo(pubkey)

    return {
      address,
      type: 'npub',
      pubkey,
      capabilities: compact({ directToken }),
    }
  }

  private async resolveNprofile(address: string): Promise<PaymentCapabilities> {
    const { pubkey, relays } = nprofileDecode(address)
    const directToken = await this.fetchDirectTokenInfo(pubkey)

    return {
      address,
      type: 'nprofile',
      pubkey,
      relays,
      capabilities: compact({ directToken }),
    }
  }

  /**
   * Where and how to send to a pubkey. A friend's card says it, with no lookup. Anyone else is
   * found by their inbox relays (10050), which are enough to send to; their mints (10019) are
   * a hint when they still publish it, and an empty list when they do not.
   * shortcut: the 10019 read stays for recipients on an older app, which still publish it; remove it once none do.
   */
  private async fetchDirectTokenInfo(pubkey: string): Promise<DirectTokenInfo | undefined> {
    const card = (await this.friendCards?.get(pubkey))?.card
    if (card && card.expiresAt > this.now()) return { mints: card.mints, dmRelays: card.relays }

    const filter: NostrFilter = { kinds: [10019], authors: [pubkey], limit: 1 }
    const [events, dmRelays] = await Promise.all([
      this.nostr.queryEvents([filter]),
      this.fetchDmRelays(pubkey),
    ])
    const info = events.length > 0 ? parseNutZapInfo(events[0]) : undefined
    const mints = info?.mints ?? []
    if (mints.length === 0 && !dmRelays) return undefined
    return { mints, p2pkPubkey: info?.p2pkPubkey, dmRelays }
  }

  private async fetchDmRelays(pubkey: string): Promise<string[] | undefined> {
    const events = await this.nostr.queryEvents([
      { kinds: [10050], authors: [pubkey], limit: 1 },
    ])
    const event = events[0]
    if (!event) return undefined
    const relays = event.tags
      .filter((tag) => tag[0] === 'relay' && tag[1])
      .map((tag) => tag[1])
    return relays.length > 0 ? relays : undefined
  }

  private async resolveLnurl(address: string): Promise<LnurlPayParams | undefined> {
    try {
      return await this.lnurl.resolvePay(address)
    } catch {
      return undefined
    }
  }
}

// ─── Helpers ───

function detectType(address: string): ResolvableAddressType {
  if (address.startsWith('npub1')) return 'npub'
  if (address.startsWith('nprofile1')) return 'nprofile'
  if (address.startsWith('lno1') || address.startsWith('lno1q')) return 'bolt12'
  if (address.includes('@')) return 'nip05'
  throw new InvalidDestinationError(`Unknown address type: ${address}`)
}

function compact<T extends Record<string, unknown>>(obj: T): T {
  const result = {} as T
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) (result as Record<string, unknown>)[k] = v
  }
  return result
}
