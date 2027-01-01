/**
 * Bootstrap fragment — incoming pipeline assembly (verbatim move from bootstrap.ts).
 *
 * Shared dedup store, ecash token receiver, and the recovery/incomingPayment/
 * pendingItems services. recoveryStoreAdapter is created and shared inside this
 * fragment because recovery and the receiver must see the same instance.
 */

// ─── Store (composition root only) ───
import { useAppStore } from "@/store";

import { RecoveryStoreAdapter } from "@/adapters/storage/recovery-store.adapter";

// ─── Ecash Token Receiver (Adapter Layer) ───
import { EcashTokenReceiver } from "@/adapters/nostr/ecash-token-receiver";
import { RelationMessageHandler } from "@/adapters/nostr/relation-message-handler";
import { ContactCardHandler } from "@/adapters/nostr/contact-card-handler";
import { CardRequestHandler } from "@/adapters/nostr/card-request-handler";
import { FriendPaymentRequestHandler } from "@/adapters/nostr/friend-payment-request-handler";
import type { FriendPaymentRequestUseCase } from "@/core/ports/driving/friend-payment-request.usecase";
import type { RelationMessenger } from "@/core/ports/driven/relation-messenger.port";
import type { IncomingRecipients } from "@/core/ports/driven/incoming-recipients.port";
import type { RelationUseCase } from "@/core/ports/driving/relation.usecase";
import type { FriendCardRepository } from "@/core/ports/driven/friend-card.repository.port";

// ─── Composition Roots ───
import type { InboxKeys } from "./inbox-keys";
import {
  createIncomingRouter,
  createIncomingSubscription,
  createSeenFallback,
} from "./incoming-subscription";
import { createRecoveryService } from "./recovery";
import { createPendingItemsService } from "./pending-items";
import { IncomingPaymentService } from "@/core/services/incoming-payment.service";

import type { WalletModule } from "@/core/ports/driven/wallet-module.port";
import type { EventBus } from "@/core/events/event-bus";
import type { NostrGatewayAdapter } from "@/adapters/nostr/nostr-gateway";
import type { DexiePendingTransferStore } from "@/adapters/storage/dexie/dexie-pending-transfer-store";
import type { DexieProcessedRepository } from "@/adapters/storage/dexie/dexie-processed.repository";
import type { TrustedMintProviderAdapter } from "@/adapters/runtime/trusted-mint-provider.adapter";
import type { DexieIncomingReviewQueue } from "@/adapters/storage/dexie/dexie-incoming-review-queue.store";
import type { TokenCodecAdapter } from "@/adapters/codec/token-codec.adapter";
import type { DexieGiftwrapCursorStore } from "@/adapters/storage/dexie/dexie-giftwrap-cursor.store";
import type { FailedIncomingStoreAdapter } from "@/adapters/storage/failed-incoming-store.adapter";
import type { DexieTransactionRepository } from "@/adapters/storage/dexie/dexie-transaction.repository";
import type { DexieReceiveRequestRepository } from "@/adapters/storage/dexie/dexie-receive-request.repository";
import type { PaymentService } from "@/core/services/payment.service";
import type { ReceiveRequestFacadeService } from "@/core/services/receive-request-facade.service";

export function assembleIncomingPipeline(deps: {
  nostrGateway: NostrGatewayAdapter;
  pendingTransferStore: DexiePendingTransferStore;
  eventBus: EventBus;
  processedStore: DexieProcessedRepository;
  trustedMintProvider: TrustedMintProviderAdapter;
  incomingReviewQueue: DexieIncomingReviewQueue;
  tokenCodec: TokenCodecAdapter;
  payment: PaymentService;
  receiveRequest: ReceiveRequestFacadeService;
  txRepo: DexieTransactionRepository;
  receiveRequestRepo: DexieReceiveRequestRepository;
  failedIncomingStore: FailedIncomingStoreAdapter;
  giftwrapCursorStore: DexieGiftwrapCursorStore | undefined;
  modules: WalletModule[];
  relation: RelationUseCase;
  friendCards: FriendCardRepository;
  relationMessenger: Pick<RelationMessenger, 'sendCard'>;
  friendPaymentRequest: FriendPaymentRequestUseCase;
  /** The receive key friends were told, listened on besides the wallet's own key. */
  inboxKeys: InboxKeys;
}) {
  const {
    relation,
    friendCards,
    relationMessenger,
    friendPaymentRequest,
    inboxKeys,
    nostrGateway,
    pendingTransferStore,
    eventBus,
    processedStore,
    trustedMintProvider,
    incomingReviewQueue,
    tokenCodec,
    payment,
    receiveRequest,
    txRepo,
    receiveRequestRepo,
    failedIncomingStore,
    giftwrapCursorStore,
    modules,
  } = deps;

  // Shared dedup store (recovery + receiver share the same store to avoid double processing)
  const recoveryStoreAdapter = new RecoveryStoreAdapter();

  // Ecash Token Receiver (Adapter Layer — discovery only; TLS owns management)
  const ecashTokenReceiver = new EcashTokenReceiver(
    pendingTransferStore,
    eventBus,
    processedStore,
    recoveryStoreAdapter,
    trustedMintProvider,
    incomingReviewQueue,
    tokenCodec,
    () => useAppStore.getState().pendingEcashRequestId,
    (pubkey) => relation.get(pubkey),
    receiveRequestRepo,
  );

  const relationHandler = new RelationMessageHandler(relation, processedStore);
  const cardHandler = new ContactCardHandler(relation, friendCards, processedStore);
  const paymentRequestHandler = new FriendPaymentRequestHandler(relation, friendPaymentRequest, processedStore);
  const cardRequestHandler = new CardRequestHandler(relation, friendCards, relationMessenger, processedStore);

  // One router for live and recovery messages; handlers for other message kinds register here.
  const route = createIncomingRouter(
    [
      // Friend messages are told apart by their rumor kind, so they go before the token receiver.
      { matches: (msg) => relationHandler.matches(msg), handle: (msg) => relationHandler.handle(msg) },
      { matches: (msg) => cardHandler.matches(msg), handle: (msg) => cardHandler.handle(msg) },
      { matches: (msg) => cardRequestHandler.matches(msg), handle: (msg) => cardRequestHandler.handle(msg) },
      { matches: (msg) => paymentRequestHandler.matches(msg), handle: (msg) => paymentRequestHandler.handle(msg) },
      {
        matches: (msg) => ecashTokenReceiver.matches(msg),
        handle: (msg, ctx) => ecashTokenReceiver.handleMessage(msg, ctx),
      },
    ],
    createSeenFallback(processedStore),
  );

  // The receive keys, read by the live subscription and by the recovery sync alike.
  const recipients: IncomingRecipients = {
    extra: () => {
      const key = inboxKeys.current();
      return [
        ...(key ? [{ pubkey: key.publicKeyHex, secret: key.privateKeyHex }] : []),
        // Keys friends may still write to until they have heard of the new one; open to all but the blocked.
        ...inboxKeys.retired().map((k) => ({ pubkey: k.publicKeyHex, secret: k.privateKeyHex, unlessBlocked: true })),
      ];
    },
    isBlocked: async (pubkey) => (await relation.get(pubkey))?.state === "blocked",
  };

  const incomingSubscription = createIncomingSubscription({
    gateway: nostrGateway,
    route,
    // Persistent relay set for the all-EOSE check (no connection snapshot)
    getPersistentRelays: () => useAppStore.getState().settings.relays,
    getExtraRecipients: recipients.extra,
    isBlocked: recipients.isBlocked,
  });

  const recovery = createRecoveryService(
    nostrGateway,
    payment,
    { route },
    receiveRequest,
    recoveryStoreAdapter,
    processedStore,
    giftwrapCursorStore,
    recipients
  );
  const incomingPayment = new IncomingPaymentService(
    payment,
    processedStore,
    failedIncomingStore,
    receiveRequest,
    txRepo,
    eventBus
  );
  const pendingItems = createPendingItemsService(
    txRepo,
    receiveRequestRepo,
    modules
  );

  return { incomingSubscription, recovery, incomingPayment, pendingItems };
}
