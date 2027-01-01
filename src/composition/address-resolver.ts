/**
 * Composition root for AddressResolverService
 */

import { AddressResolverService } from '@/core/services/address-resolver.service'
import type { AddressResolverUseCase } from '@/core/ports/driving/address-resolver.usecase'
import type { Nip05Resolver } from '@/core/ports/driven/nip05-resolver.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { LnurlGateway } from '@/core/ports/driven/lnurl-gateway.port'
import type { FriendCardRepository } from '@/core/ports/driven/friend-card.repository.port'

export function createAddressResolver(
  nip05: Nip05Resolver,
  nostr: Pick<NostrGateway, 'queryEvents' | 'queryEventsFrom'>,
  lnurl: Pick<LnurlGateway, 'resolvePay'>,
  friendCards?: Pick<FriendCardRepository, 'get'>,
): AddressResolverUseCase {
  return new AddressResolverService(nip05, nostr, lnurl, friendCards)
}
