/**
 * Non-module boundary adapter assembly (extracted from bootstrap.ts).
 *
 * LNURL/NIP-05 resolvers, Nostr payment transport, external mnemonic
 * recovery/discovery adapters.
 */

// ─── Store (composition root only) ───
import { useAppStore } from "@/store";

import { DirectLnurlAdapter } from "@/adapters/lnurl/direct-lnurl.adapter";
import { Nip05ResolverAdapter } from "@/adapters/nip05/nip05-resolver";
import { NostrPaymentTransport } from "@/adapters/nostr/nostr-payment-transport";
import { NostrExternalMnemonicMintDiscoveryAdapter } from "@/adapters/nostr/external-mnemonic-mint-discovery.adapter";
import { KeyManagerAdapter } from "@/adapters/crypto/key-manager.adapter";

// ─── Coco (composition root only) ───
import {
  createExternalMnemonicRecovery,
  decodeTokenForPaymentPayload,
} from "@/modules/cashu";

import { DEFAULT_RELAYS } from "@/core/constants";

import type { NostrGatewayAdapter } from "@/adapters/nostr/nostr-gateway";
import type { FriendCardRepository } from "@/core/ports/driven/friend-card.repository.port";

/** Relays to look on when finding what another wallet's recovery phrase left behind. */
export const discoveryRelays = (): string[] => [
  ...DEFAULT_RELAYS,
  ...(useAppStore.getState().settings.relays || []),
]

export function assembleEdgeAdapters(deps: {
  nostrGateway: NostrGatewayAdapter;
  friendCards: FriendCardRepository;
}) {
  const { nostrGateway, friendCards } = deps;

  const lnurlAdapter = new DirectLnurlAdapter();
  const nip05Adapter = new Nip05ResolverAdapter();
  const outgoingTransport = new NostrPaymentTransport(
    nostrGateway,
    decodeTokenForPaymentPayload,
    friendCards,
  );
  const externalMnemonicRecovery = createExternalMnemonicRecovery();
  const externalMnemonicMintDiscovery =
    new NostrExternalMnemonicMintDiscoveryAdapter(
      nostrGateway,
      new KeyManagerAdapter(),
      {
        getDiscoveryRelays: discoveryRelays,
      }
    );

  return {
    lnurlAdapter,
    nip05Adapter,
    outgoingTransport,
    externalMnemonicRecovery,
    externalMnemonicMintDiscovery,
  };
}
