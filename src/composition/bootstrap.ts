/**
 * Bootstrap — Composition Root (the only boundary-crossing point).
 *
 * Assembly is split into per-domain pieces (bootstrap-*.ts) — this file is the
 * orchestrator that calls them in the original execution order and passes
 * instances between them explicitly as arguments. Only the pieces and this file
 * may import from modules/, adapters/, and core/services/.
 *
 * Called from MainApp.tsx after unlock (needs seed + nostrPrivkey).
 */

// ─── Core ───
import { createEventBus } from "@/core/events/event-bus";
import { readKillSwitches } from "@/core/utils/kill-switch";

// ─── Assembly pieces (bootstrap-*.ts — original section order) ───
import { assembleStorage } from "./bootstrap-storage";
import { assembleNostrGateway } from "./bootstrap-nostr";
import { assembleCashuModule } from "./bootstrap-cashu";
import { assembleEdgeAdapters } from "./bootstrap-adapters";
import { assembleTransferLifecycle } from "./bootstrap-transfer";
import { assembleCoreServices } from "./bootstrap-services";
import { connectStoreBridges } from "./bootstrap-store-bridges";
import { createLifecycle } from "./bootstrap-lifecycle";
import { assembleIncomingPipeline } from "./bootstrap-incoming";
import { createRelation } from "./relation";
import { CardRefresher } from "./card-refresher";
import { PushContentSync } from "./push-content-sync";
import { PushContentStore } from "@/adapters/runtime/push-content-store";
import { PushTargetCache } from "@/adapters/runtime/push-target-cache";
import { CARD_MISSED_KEY, CARD_SENT_KEY, MINT_BACKUP_SENT_KEY, RELAY_LIST_SENT_KEY, SentFingerprintStore } from "@/adapters/storage/sent-fingerprint.store.adapter";
import { NostrMintBackupStore } from "@/adapters/nostr/nostr-mint-backup-store.adapter";
import { MintBackupRefresher } from "./mint-backup-refresher";
import { RelayListRefresher } from "./relay-list-refresher";
import { createInboxKeys, rotateOnFriendEnded } from "./inbox-keys";
import { LocalInboxEpochStore } from "@/adapters/storage/inbox-epoch.store.adapter";
import { LocalNotifyKeyStore } from "@/adapters/storage/notify-key.store.adapter";
import { createFriendPaymentRequests } from "./friend-payment-request";
import { FriendPaymentRequestSender } from "@/core/services/friend-payment-request-sender.service";
import { useAppStore } from "@/store";
import { assembleFacadeServices } from "./bootstrap-facades";
import { createAccountBackup } from "./account-backup";
import { AccountBackupScheduler } from "./account-backup.scheduler";
import { discoveryRelays } from "./bootstrap-adapters";
import { readSwapOutConfig } from "./swap-out-config";
import { createSwapOut, type SwapOutBundle } from "./swap-out";
import { SwapOutWatcher } from "./swap-out.watcher";
import {
  connectServiceWorkerMessages,
  shouldNotifyWithWalletSetting,
} from "./notification.observer";
import { connectSwapPush, swapPushSettings } from "./swap-push.observer";
import { getUsageStats } from "./usage-stats";
import i18n from "@/i18n";

// ─── Remaining inline wiring (P2PK, cleanup, exchange rate, diagnostics) ───
import { CocoP2PKKeyManager } from "@/adapters/crypto/p2pk-key-manager.adapter";
import { getCashuKeyring } from "@/modules/cashu/cashu-runtime";
import {
  addMint as trustMintInCoco,
  removeMintFromCoco,
} from "@/modules/cashu";
import { clearMintData } from "@/adapters/storage/dexie/schema";
import { removeMintArtifacts } from "./remove-mint";
import { exchangeRateService } from "./exchange-rate";
import { flushNetCounters, incrementNetCounter, readNetCounters } from "@/adapters/telemetry/net-counters";

// ─── Types ───
import type { CashuModule } from "@/modules/cashu/cashu.module";
import type { OperationMap } from "@/core/ports/driven/operation-map.port";
import type { ServiceRegistry } from "@/core/ports/driving/service-registry";

// ─── Routing types (removed once SendFlow migrates) ───
export type {
  RouteSelection,
  RouteContext,
  RouteExecutionResult,
} from "@/core/domain/routing";
import type {
  RouteSelection,
  RouteContext,
  RouteExecutionResult,
} from "@/core/domain/routing";
import type { Result } from "@/core/domain/result";
import { isOpenSwapOutPayment } from "@/core/domain/swap-out";
import type { BaseError } from "@/core/errors";

type RouteResult = Result<RouteExecutionResult, BaseError>;

// ─── Bootstrap Input ───

interface BootstrapDeps {
  /** Nostr private key (hex) — available after unlock */
  nostrPrivateKeyHex: string;
  /** BIP-39 seed — derives the support key and the account backup key; never stored */
  bip39Seed: Uint8Array;
}

export interface BootstrapResult extends ServiceRegistry {
  // ─── Module instances ───
  readonly cashuModule: CashuModule;
  readonly operationMap: OperationMap;

  // ─── Lifecycle (MainApp only) ───
  activate(): Promise<void>;
  onResume(): Promise<void>;
  onPause(): Promise<void>;
  /** Clean up timers/subscriptions on registry swap/disposal (flusher, TLS polling, watcher, gateway) */
  dispose(): Promise<void>;
  disconnectBridge(): void;
  disconnectGiftWrapSettlement(): void;

  // ─── Balance refresh (includes store update, composition-root wiring) ───
  refreshBalance(): Promise<void>;

  // ─── Cleanup ───
  // Logout wiping is owned entirely by composition/logout.ts (wipeAccountData) —
  // per-piece deletes (deleteCocoData/deleteAllContacts/clearRecoverySyncState,
  // etc.) are superseded by the clear-all-tables + DB delete + localStorage policy.
  readonly cleanup: {
    /** Clean up artifacts when removing a single mint (remove-mint flow only) */
    clearMintData(mintUrl: string): Promise<void>;
  };

  // ─── Exchange rate ───
  readonly exchangeRate: {
    loadCachedRates(): Promise<void>;
    fetchRates(): void;
    refreshIfStale(): Promise<void>;
  };

  // ─── Routing (to be removed) ───
  executeRoute(
    selection: RouteSelection,
    context: RouteContext
  ): Promise<RouteResult>;
  resolveRouteInvoice(
    selection: RouteSelection,
    context: RouteContext
  ): Promise<Result<string, BaseError>>;

  // ─── P2PK, offline token ───
  readonly p2pkKeyManager: { getCurrentKey(): Promise<{ pubkey: string }> };
  storeOfflineToken(
    token: string,
    amount: number,
    mintUrl: string,
    dleqStatus: "valid" | "missing"
  ): Promise<string>;
  trustMint(mintUrl: string): Promise<void>;
}

// ─── Bootstrap ───

export function createBootstrap(deps: BootstrapDeps): BootstrapResult {
  // 1. Infrastructure
  const eventBus = createEventBus();
  const swapOutConfig = readSwapOutConfig();
  let swapOut: SwapOutBundle | null = null;
  let swapOutWatcher: SwapOutWatcher | null = null;
  let accountBackupScheduler: AccountBackupScheduler | null = null;
  const excludeMeltOperations = async (): Promise<Set<string>> => {
    const excluded = new Set<string>();
    if (!swapOut) return excluded;
    const records = await swapOut.store.listActive();
    for (const record of records) {
      for (const payment of record.payments) {
        if (payment.operationId && isOpenSwapOutPayment(payment.status)) {
          excluded.add(payment.operationId);
        }
      }
    }
    return excluded;
  };
  const {
    txRepo,
    contactRepo,
    friendCards,
    pendingOpRepo,
    operationMap,
    failedIncomingStore,
    processedStore,
    settingsRepo,
    receiveRequestRepo,
    balanceCache,
    trustedMintProvider,
    incomingReviewQueue,
  } = assembleStorage();

  // 2. Nostr Gateway
  // kill-switch snapshot — read once at bootstrap to branch assembly
  const killSwitches = readKillSwitches();
  const { giftwrapCursorStore, nostrGateway } = assembleNostrGateway({
    nostrPrivateKeyHex: deps.nostrPrivateKeyHex,
    killSwitches,
  });

  // 3. Cashu Module (caller invokes initialize() with the seed)
  const { cashuBackend, cashuModule, modules } = assembleCashuModule({
    pendingOpRepo,
    txRepo,
    eventBus,
    excludeMeltOperations,
  });

  // 4. Non-module adapters
  const {
    lnurlAdapter,
    nip05Adapter,
    outgoingTransport,
    externalMnemonicRecovery,
    externalMnemonicMintDiscovery,
  } = assembleEdgeAdapters({ nostrGateway, friendCards, nostrPrivateKeyHex: deps.nostrPrivateKeyHex });

  // 5. TransferLifecycleService + gift-wrap settlement bridge
  const {
    pendingTransferStore,
    tokenCodec,
    transferLifecycle,
    disconnectGiftWrapSettlement,
  } = assembleTransferLifecycle({
    cashuBackend,
    outgoingTransport,
    eventBus,
    operationMap,
    nostrGateway,
  });

  // 5. Services (+ 5b RecoveryScheduler + recovery-split delegation wiring)
  const {
    payment,
    tokenReceiver,
    balance,
    swap,
    contact,
    profile,
    inputRouter,
    addressResolver,
    receiveRequest,
    recoveryScheduler,
  } = assembleCoreServices({
    friendCards,
    isFriend: async (pubkey) => (await relation.get(pubkey))?.state === "friend",
    modules,
    txRepo,
    contactRepo,
    pendingOpRepo,
    operationMap,
    processedStore,
    settingsRepo,
    receiveRequestRepo,
    incomingReviewQueue,
    eventBus,
    killSwitches,
    cashuBackend,
    nostrGateway,
    lnurlAdapter,
    nip05Adapter,
    transferLifecycle,
  });

  // 6. P2PK key manager
  const p2pkKeyManager = new CocoP2PKKeyManager(getCashuKeyring);

  // 7~8. Cold-start cache + EventBus→Store / Transfer→Tx bridges
  const {
    balanceRefresh,
    disconnectBridge,
    disconnectTransferBridge,
    seedSwapOuts,
    refreshSwapOutInFlight,
  } = connectStoreBridges({
    balanceCache,
    balance,
    eventBus,
    receiveRequest,
    txRepo,
    getSwapOut: () => swapOut?.service ?? null,
  });

  // 8. Lifecycle (activate/onResume/onPause/dispose — definitions only, no side effects).
  // mintHealth/reclaim/incomingSubscription are created below in 9~13 — pass the
  // original TDZ-safe closure captures explicitly as lazy getter args (same deref
  // at call time).
  const { activate, onResume, onPause, dispose: disposeLifecycle } = createLifecycle({
    nostrPrivateKeyHex: deps.nostrPrivateKeyHex,
    killSwitches,
    eventBus,
    operationMap,
    txRepo,
    incomingReviewQueue,
    nostrGateway,
    transferLifecycle,
    getMintHealth: () => mintHealth,
    getReclaim: () => reclaim,
    getIncomingSubscription: () => incomingSubscription,
    getPushNotifications: () => pushNotifications,
    getNpubcashWatcher: () => npubcashQuoteWatcher,
    getSwapOutWatcher: () => swapOutWatcher,
    getAccountBackupScheduler: () => accountBackupScheduler,
    getRelation: () => relation,
    getSettingsSyncs: () => settingsSyncs,
    getFriendPaymentRequests: () => friendPaymentRequest,
  });

  // The key friends write to: made from the seed and a number kept on the device and in the account backup.
  const inboxEpoch = new LocalInboxEpochStore();
  const inboxKeys = createInboxKeys({ getSeed: () => deps.bip39Seed, epoch: inboxEpoch, notifyKey: new LocalNotifyKeyStore() });

  // The friend relations, before the incoming pipeline: its router sends friend messages to them.
  // The sealed push target is made by the push adapter and carried on my card.
  const pushTargetCache = new PushTargetCache();
  const cardSource = () => ({
    ...useAppStore.getState().settings,
    pushTarget: pushTargetCache.get(),
  });
  // Friends seal push text to my notify key only when I chose to see it: the card names it only then.
  const notifyPub = () => {
    const { pushNotificationsEnabled, pushShowContent } = useAppStore.getState().settings;
    return pushNotificationsEnabled && pushShowContent ? inboxKeys.notifyCurrent().publicKeyHex : undefined;
  };
  const { relation, messenger: relationMessenger } = createRelation({
    friendCards,
    nostrGateway,
    eventBus,
    getSettings: cardSource,
    getInboxPub: () => inboxKeys.expose()?.publicKeyHex,
    getNotifyPub: notifyPub,
  });

  const cardRefresher = new CardRefresher(
    relation,
    () => ({ ...cardSource(), inboxPub: inboxKeys.current()?.publicKeyHex, notifyPub: notifyPub() }),
    (onChange) => {
      // A friend ending replaces my receive key, which the card names, so the friends that remain are told.
      const offSettings = useAppStore.subscribe((s) => s.settings, onChange);
      const offFriend = eventBus.on("relation:friend-ended", onChange);
      const offPush = pushTargetCache.subscribe(onChange);
      return () => {
        offSettings();
        offFriend();
        offPush();
      };
    },
    new SentFingerprintStore(CARD_SENT_KEY),
    undefined,
    new SentFingerprintStore(CARD_MISSED_KEY),
  );
  const mintBackupRefresher = new MintBackupRefresher(
    new NostrMintBackupStore(nostrGateway, { getSeed: () => deps.bip39Seed }),
    () => useAppStore.getState().settings.mints,
    (onChange) => useAppStore.subscribe((s) => s.settings.mints, onChange),
    new SentFingerprintStore(MINT_BACKUP_SENT_KEY),
  );
  const relayListRefresher = new RelayListRefresher(
    profile,
    () => useAppStore.getState().nostrPubkey,
    () => useAppStore.getState().settings.relays,
    (onChange) => useAppStore.subscribe((s) => s.settings.relays, onChange),
    new SentFingerprintStore(RELAY_LIST_SENT_KEY),
  );
  // What the service worker needs to show a push's text, kept current while content is on and cleared when it is off.
  const pushContentSync = new PushContentSync({
    settings: () => useAppStore.getState().settings,
    keys: inboxKeys,
    relation,
    contacts: contact,
    store: new PushContentStore(),
    listen: (onChange) => {
      const offSettings = useAppStore.subscribe((s) => s.settings, onChange);
      const offs = [
        eventBus.on("contacts:changed", onChange),
        eventBus.on("relations:changed", onChange),
        eventBus.on("relation:friend-ended", onChange),
      ];
      return () => {
        offSettings();
        for (const off of offs) off();
      };
    },
  });
  const settingsSyncs = [cardRefresher, mintBackupRefresher, relayListRefresher, pushContentSync];

  const friendPaymentRequest = createFriendPaymentRequests({ tokenCodec, eventBus });

  // 9~11. Shared dedup store + Nostr incoming watcher + receive services
  const { incomingSubscription, recovery, incomingPayment, pendingItems } =
    assembleIncomingPipeline({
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
      relation,
      friendCards,
      relationMessenger,
      friendPaymentRequest,
      inboxKeys,
    });

  // A friend I end still holds the card with my receive key: make a new one and listen on it.
  rotateOnFriendEnded({ eventBus, inboxKeys, incomingSubscription });

  // The one account backup service: the restore from a phrase and the automatic saves share its queue.
  const accountBackup = createAccountBackup({
    nostrGateway,
    contactRepo,
    bip39Seed: deps.bip39Seed,
    eventBus,
    getDiscoveryRelays: discoveryRelays,
    inboxEpoch,
  });
  if (!killSwitches["account-backup"]) {
    accountBackupScheduler = new AccountBackupScheduler(accountBackup, eventBus, undefined, () => relation.requestMissingCards());
  }

  // 13. New services
  const {
    routePaymentOperator,
    crypto,
    inputParser,
    routing,
    mintMetadata,
    mintHealth,
    mintInfo,
    reclaim,
    transactionMgmt,
    routeExecution,
    paymentRequest,
    paymentAlias,
    npubcashQuoteWatcher,
    trustRegistry,
    nostrDirectPayment,
    externalWalletRecovery,
    support,
    pushNotifications,
    pushDevTools,
  } = assembleFacadeServices({
    pushTargetCache,
    killSwitches,
    eventBus,
    cashuBackend,
    tokenCodec,
    lnurlAdapter,
    outgoingTransport,
    txRepo,
    pendingOpRepo,
    settingsRepo,
    tokenReceiver,
    transferLifecycle,
    payment,
    addressResolver,
    externalMnemonicMintDiscovery,
    externalMnemonicRecovery,
    accountBackup,
    friendPaymentRequest,
    bip39Seed: deps.bip39Seed,
    nostrPrivateKeyHex: deps.nostrPrivateKeyHex,
  });

  swapOut = createSwapOut({
    config: swapOutConfig,
    routePaymentOperator,
    eventBus,
    txRepo,
  });
  swapOutWatcher = new SwapOutWatcher({
    service: swapOut.service,
    eventBus,
    pollIntervalMs: swapOutConfig.pollIntervalMs,
    refreshInFlight: refreshSwapOutInFlight,
    logger: { warn: (message) => console.warn("[SwapOut]", message) },
  });
  void seedSwapOuts();
  // Foreground pushes handed over by the service worker go through the wallet
  // setting gate ("hide while using the app", default on). The listener lives on
  // the per-bootstrap service worker container; no explicit teardown needed.
  connectServiceWorkerMessages(
    typeof navigator !== "undefined" && "serviceWorker" in navigator
      ? navigator.serviceWorker
      : null,
    pushNotifications,
    { shouldNotify: shouldNotifyWithWalletSetting },
  );
  // Keep the push server watching an on-chain swap while the app is closed
  // (opt-in; see the swap alerts setting).
  // Dev server only: lets a browser automation script drive swap events and push without
  // a real provider. Folded away in production builds.
  if (import.meta.env.DEV) {
    (globalThis as { __zappiDev?: unknown }).__zappiDev = { eventBus, pushNotifications };
  }
  connectSwapPush({
    eventBus,
    swapOut: swapOut.service,
    push: pushNotifications,
    t: (key) => i18n.t(key as string, { defaultValue: key }),
    ...swapPushSettings(),
  });

  const usageStats = getUsageStats();

  const friendPaymentRequester = new FriendPaymentRequestSender(
    relation,
    relationMessenger,
    paymentRequest,
    receiveRequest,
    crypto,
    () => {
      const { nostrPubkey, settings } = useAppStore.getState();
      return nostrPubkey ? { pubkey: nostrPubkey, relays: settings.relays ?? [] } : null;
    },
  );

  return {
    // ─── ServiceRegistry (driving ports only) ───
    eventBus,
    usageStats,
    payment,
    balance,
    swap,
    contact,
    relation,
    friendPaymentRequest,
    friendPaymentRequester,
    profile,
    inputRouter,
    addressResolver,
    recovery,
    incomingPayment,
    recoveryScheduler,
    processedStore,
    incomingReviewQueue,
    nostrGateway,
    pendingItems,
    mintMetadata,
    mintHealth,
    mintInfo,
    crypto,
    receiveRequest,
    reclaim,
    transactionMgmt,
    inputParser,
    paymentRequest,
    routing,
    paymentAlias,
    trustRegistry,
    support,
    nostrDirectPayment,
    externalWalletRecovery,
    // Diagnostic counter read surface — injected here so the UI never imports the
    // net-counters adapter directly.
    diagnostics: {
      readNetCounters,
      recordDbUpgradeFailed: () => {
        incrementNetCounter("coco_db_upgrade_failed");
        void flushNetCounters().catch(() => {});
      },
    },
    transferLifecycle,
    swapOut: swapOut.service,
    pushNotifications,
    pushDevTools,

    // ─── BootstrapResult extensions (MainApp only) ───
    cashuModule,
    operationMap,

    // Lifecycle
    activate,
    onResume,
    onPause,
    dispose: () => {
      const stopped = disposeLifecycle();
      swapOutWatcher?.stop();
      swapOut?.dispose();
      disconnectTransferBridge();
      return Promise.all([stopped, disconnectTransferBridge.waitForIdle()]).then(() => {});
    },
    disconnectBridge,
    disconnectGiftWrapSettlement,

    // Balance refresh (includes store update)
    refreshBalance: balanceRefresh,

    // Cleanup — full logout wiping is composition/logout.ts's responsibility
    cleanup: {
      clearMintData: (mintUrl: string) =>
        removeMintArtifacts(
          {
            txRepo,
            removeMintFromSdk: removeMintFromCoco,
            clearLocalMintData: clearMintData,
          },
          mintUrl
        ),
    },

    // Exchange rate
    exchangeRate: {
      loadCachedRates: () => exchangeRateService.loadCachedRates(),
      fetchRates: () => {
        exchangeRateService.fetchRates().catch(() => {});
      },
      refreshIfStale: () => exchangeRateService.refreshIfStale(),
    },

    // Routing
    executeRoute: (selection: RouteSelection, context: RouteContext) =>
      routeExecution.executeRoute(selection, context),
    resolveRouteInvoice: (selection: RouteSelection, context: RouteContext) =>
      routeExecution.resolveInvoice(selection, context),

    // P2PK + offline token
    p2pkKeyManager,
    storeOfflineToken: (
      token: string,
      amount: number,
      mintUrl: string,
      dleqStatus: "valid" | "missing"
    ) => cashuBackend.storeOfflineToken(token, amount, mintUrl, dleqStatus),
    trustMint: trustMintInCoco,
  };
}
