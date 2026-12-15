/**
 * Lifecycle module: activate/onResume/onPause/dispose.
 *
 * Zero side effects at composition time — this function only defines closures and
 * declares internal mutable state (function-scoped, so it's fresh per bootstrap
 * generation).
 *
 * Forward references (mintHealth/reclaim/nostrIncomingWatcher, built later) are
 * passed as lazy getters and dereferenced at call time — avoiding TDZ issues and
 * implicit module state.
 */

import { exchangeRateService } from "./exchange-rate";
import { connectCocoEventBridge } from "./coco-event-bridge";

import { derivePublicKey } from "@/adapters/nostr/internal/nostr-crypto";
import {
  enableCashuWatchers,
  getCashuRuntimeManager,
  pauseCashuSubscriptions,
  recheckCashuPendingMintQuotes,
  resumeCashuSubscriptions,
} from "@/modules/cashu/cashu-runtime";
import {
  flushNetCounters,
  startNetCounterFlusher,
} from "@/adapters/telemetry/net-counters";
import { broadcastSync, getBroadcastChannel } from "@/utils/cross-tab-sync";
import { tagStorageInitError } from "./storage-init-error";
import { DEFAULT_RELAYS, STORAGE_KEYS } from "@/core/constants";

// ─── Store (composition-root access only) ───
import { useAppStore } from "@/store";

import type { EventBus } from "@/core/events/event-bus";
import type { KillSwitches } from "@/core/utils/kill-switch";
import type { NostrGatewayAdapter } from "@/adapters/nostr/nostr-gateway";
import type { NostrIncomingWatcher } from "@/adapters/nostr/nostr-incoming-watcher";
import type { createNpubcashQuoteWatcher } from "./npubcash-quote-watcher";
import type { DexieOperationMap } from "@/adapters/storage/dexie/dexie-operation-map";
import type { DexieTransactionRepository } from "@/adapters/storage/dexie/dexie-transaction.repository";
import type { DexieIncomingReviewQueue } from "@/adapters/storage/dexie/dexie-incoming-review-queue.store";
import type { TransferLifecycleService } from "@/core/services/transfer-lifecycle.service";
import type { MintHealthFacadeService } from "@/core/services/mint-health-facade.service";
import type { ReclaimService } from "@/core/services/reclaim.service";
import type { OnchainReceiveUseCase } from "@/core/ports/driving/onchain-receive.usecase";

type NpubcashQuoteWatcher = ReturnType<typeof createNpubcashQuoteWatcher>;

export function createLifecycle(deps: {
  nostrPrivateKeyHex: string;
  killSwitches: KillSwitches;
  eventBus: EventBus;
  operationMap: DexieOperationMap;
  txRepo: DexieTransactionRepository;
  incomingReviewQueue: DexieIncomingReviewQueue;
  nostrGateway: NostrGatewayAdapter;
  transferLifecycle: TransferLifecycleService;
  /** Forward reference — dereferenced at call time */
  getMintHealth: () => MintHealthFacadeService;
  getReclaim: () => ReclaimService;
  getNostrIncomingWatcher: () => NostrIncomingWatcher;
  getNpubcashWatcher: () => NpubcashQuoteWatcher;
  getOnchainReceive: () => OnchainReceiveUseCase;
}) {
  const {
    nostrPrivateKeyHex,
    killSwitches,
    eventBus,
    operationMap,
    txRepo,
    incomingReviewQueue,
    nostrGateway,
    transferLifecycle,
    getMintHealth,
    getReclaim,
    getNostrIncomingWatcher,
    getNpubcashWatcher,
    getOnchainReceive,
  } = deps;

  let netCounterFlusherStop: (() => void) | null = null;
  let mintReconnectStop: (() => void) | null = null;
  let onchainReceiveStop: (() => void) | null = null;

  // Liveness heartbeat: mobile freeze/kill never emits visibilitychange:hidden,
  // so we record lastAliveAt every 60s while foregrounded to judge how long we
  // were away. A missing/corrupt record is treated as >5min (conservative = full
  // recheck). The key comes from STORAGE_KEYS so the logout wipe (wipeAccountData)
  // and the writer share one constant — drift is impossible.
  const LAST_ALIVE_KEY = STORAGE_KEYS.LAST_ALIVE;
  const RESUME_RECHECK_THRESHOLD_MS = 5 * 60 * 1000;
  const markAlive = () => {
    try {
      localStorage.setItem(LAST_ALIVE_KEY, String(Date.now()));
    } catch {
      /* storage unavailable — awayLongEnough falls back to true */
    }
  };
  const awayLongEnough = (): boolean => {
    try {
      const raw = localStorage.getItem(LAST_ALIVE_KEY);
      const at = raw ? Number(raw) : NaN;
      if (!Number.isFinite(at) || at <= 0) return true;
      return Date.now() - at > RESUME_RECHECK_THRESHOLD_MS;
    } catch {
      return true;
    }
  };
  // Measure foreground liveness only: if the interval kept running during pause,
  // a hidden tab's throttled tick would keep updating lastAliveAt, making a long
  // background return look like a short absence. Stopped on pause, resumed on resume.
  let aliveHeartbeatStop: (() => void) | null = null;
  const startAliveHeartbeat = () => {
    if (aliveHeartbeatStop) return;
    markAlive();
    const timer = setInterval(markAlive, 60_000);
    aliveHeartbeatStop = () => clearInterval(timer);
  };
  const stopAliveHeartbeat = () => {
    if (aliveHeartbeatStop) {
      aliveHeartbeatStop();
      aliveHeartbeatStop = null;
    }
  };
  // pause-during-activate race guard: prevents activate's startPolling from
  // starting a timer after the app has already gone to the background.
  let paused = false;
  let disposed = false;

  // TLS monitor mode: with ks.tls-sweep ON, the legacy path bulk-polls every 30s
  // (a remote round-trip per transfer); OFF runs a 120s stuck-sweep (local first
  // pass, one remote matrix check only for stuck transfers). Both stops are called
  // so a previous mode's timer can't survive a switch toggle + re-unlock.
  const startTransferMonitor = () => {
    if (killSwitches["tls-sweep"]) {
      transferLifecycle.startPolling(30000);
    } else {
      transferLifecycle.startStuckSweep(120_000);
    }
  };
  const stopTransferMonitor = () => {
    transferLifecycle.stopPolling();
    transferLifecycle.stopStuckSweep();
  };

  // Cross-tab sweep resume wiring: a tab that stopped at pending-0 must not miss a
  // transfer created in another tab. The watcher path (incoming:received) bypasses
  // TLS, so its local ensure is wired here too.
  let transferSweepWiringStop: (() => void) | null = null;
  const wireTransferSweepSignals = () => {
    if (transferSweepWiringStop) return;
    const unsubs: Array<() => void> = [];
    unsubs.push(
      eventBus.on("transfer:submitted", () => {
        broadcastSync("transfer_created");
      })
    );
    unsubs.push(
      eventBus.on("incoming:received", () => {
        transferLifecycle.ensureSweepScheduled();
        broadcastSync("transfer_created");
      })
    );
    const channel = getBroadcastChannel();
    if (channel) {
      const onMessage = (event: MessageEvent) => {
        if ((event.data as { type?: string })?.type === "transfer_created") {
          transferLifecycle.ensureSweepScheduled();
        }
      };
      channel.addEventListener("message", onMessage);
      unsubs.push(() => channel.removeEventListener("message", onMessage));
    }
    transferSweepWiringStop = () => {
      unsubs.forEach((u) => u());
      transferSweepWiringStop = null;
    };
  };
  // Survives activate()'s memo being cleared on retry; keyed per manager instance.
  const observersAttachedManagers = new WeakSet<object>();

  // Backfill onchain claims coco missed while closed/frozen. Single-flight: an
  // overlapping trigger shares the running pass instead of starting a second.
  let onchainSync: Promise<void> | null = null;
  const syncOnchainDeposits = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (onchainSync) return onchainSync;
    const mintUrls = [...useAppStore.getState().settings.mints];
    onchainSync = (async () => {
      try {
        for (const mintUrl of mintUrls) {
          if (disposed) return;
          try {
            await getOnchainReceive().sync(mintUrl);
          } catch (error) {
            // One mint's failure must never block the others (or activate/resume).
            console.warn("[Onchain] sync failed", mintUrl, error);
          }
        }
      } finally {
        onchainSync = null;
      }
    })();
    return onchainSync;
  };

  const runActivate = async () => {
    if (disposed) return;
    const manager = await getCashuRuntimeManager().catch((error) => {
      throw tagStorageInitError(error);
    });
    if (disposed) return;

    // Start the aggregate-counter flush interval — once only, even on re-invocation
    if (!netCounterFlusherStop) {
      netCounterFlusherStop = startNetCounterFlusher();
    }

    // Start the liveness heartbeat — the source for the resume recheck decision
    startAliveHeartbeat();

    // Establish the persistent relay set (DEFAULT_RELAYS + settings.relays). The
    // legacy path connected implicitly via the connect(params.relays) side effect
    // inside fetchGiftWraps/sendDM, but the controller path never reaches that line,
    // so connect explicitly here. Safe as fire-and-forget: the subscription-attach
    // guarantee binds automatically to relays that connect after registration.
    // Harmless on the legacy path (ks ON) too — it just runs the implicit connect early.
    nostrGateway
      .connect([
        ...new Set([...DEFAULT_RELAYS, ...useAppStore.getState().settings.relays]),
      ])
      .catch((e) => console.warn("[Bootstrap] relay connect failed:", e));

    // Hydrate the review queue at boot: restore the previous session's unresolved
    // reviews into the Zustand mirror so the confirmation modal reappears. store
    // enqueue is idempotent on externalId, so overlap with watcher re-receipt is harmless.
    incomingReviewQueue
      .listAll()
      .then((reviews) => {
        if (disposed) return;
        const { enqueueIncomingReview } = useAppStore.getState();
        reviews.forEach(enqueueIncomingReview);
      })
      .catch((e) => console.error("[Bootstrap] review hydrate failed:", e));

    // Single owner of health refresh on reconnect (previously each use-mint-health
    // hook instance registered its own reconnect effect). Routed through mintHealth
    // regardless of the switch, so it works on the legacy path too.
    if (!mintReconnectStop && typeof window !== "undefined") {
      const handleOnline = () => {
        // Refresh the status cache — the old store.mints[].isOnline sync is gone
        // (ghost-state removal); only the health probe's metadata back-injection remains.
        getMintHealth()
          .checkAllMints(useAppStore.getState().settings.mints)
          .catch(() => {});
      };
      window.addEventListener("online", handleOnline);
      mintReconnectStop = () =>
        window.removeEventListener("online", handleOnline);
    }

    // Inject OperationMap + TxRepo into mintQuoteObserver (prevents duplicate TX creation)
    const { injectDependencies } = await import(
      "@/composition/mint-quote-observer"
    );
    if (disposed) return;
    injectDependencies(operationMap, txRepo);

    if (!observersAttachedManagers.has(manager)) {
      // Mint quote observer (mint-op:finalized → Transaction DB record)
      const { connectMintQuoteObserver } = await import(
        "@/composition/mint-quote-observer"
      );
      if (disposed) return;
      connectMintQuoteObserver(manager);

      // Connect the send token observer (shares bootstrap's manager instance)
      const { connectSendTokenObserver } = await import(
        "@/composition/send-token-observer"
      );
      if (disposed) return;
      connectSendTokenObserver(manager, {
        operationMap,
        lifecycle: getReclaim(),
      });

      // Transfer SDK Bridge: Coco push events → TLS transfer resolution
      const { connectTransferSdkBridge } = await import(
        "@/composition/transfer-sdk-bridge"
      );
      if (disposed) return;
      connectTransferSdkBridge(manager, transferLifecycle);

      connectCocoEventBridge(manager, eventBus);
      observersAttachedManagers.add(manager);
    }

    // Onchain deposits: record claims once the observers exist. start() is idempotent,
    // the stored stop keeps a retried activate from subscribing twice.
    if (!onchainReceiveStop) {
      onchainReceiveStop = getOnchainReceive().start();
    }

    await enableCashuWatchers();
    if (disposed) return;

    // After the watchers: coco auto-claims first, then history is backfilled.
    void syncOnchainDeposits();

    // Start the Nostr incoming watcher (once, after app unlock)
    getNostrIncomingWatcher().start(derivePublicKey(nostrPrivateKeyHex));

    // Guard on paused: activate awaits above, so it may already be backgrounded.
    if (!paused) {
      getNpubcashWatcher().start().catch((e) =>
        console.error("[Bootstrap] npubcash watcher start failed:", e)
      );
    }

    // TLS: on app start, recover active transfers and start monitoring
    transferLifecycle.recoverTransfers().catch(console.error);
    wireTransferSweepSignals();
    if (!paused) {
      startTransferMonitor();
    }

    // Clean up stuck mint ops inside the Coco SDK (>1 day → abandon, else → attempt recovery)
    // + once per process: cancel crash-leftover 'prepared' send/melt ops whose
    // reservations would otherwise depress the spendable balance forever.
    import('@/modules/cashu/internal/cashu-recovery')
      .then(({ cleanAndRecoverStaleMintOps, sweepStalePreparedOps }) => {
        if (disposed) return;
        cleanAndRecoverStaleMintOps().catch(console.error);
        sweepStalePreparedOps().catch(console.error);
      })
      .catch(() => {});
  };

  let activationPromise: Promise<void> | null = null;

  const activate = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (activationPromise) return activationPromise;
    activationPromise = runActivate().catch((error) => {
      activationPromise = null;
      throw error;
    });
    return activationPromise;
  };

  const onResume = async () => {
    if (disposed) return;
    paused = false;
    // Restart before any await — start/stop must follow visibility order, or a late onPause clobbers this start.
    getNpubcashWatcher().stop();
    getNpubcashWatcher().start().catch((e) =>
      console.error("[Bootstrap] npubcash watcher start failed:", e)
    );
    // Decide before startAliveHeartbeat refreshes lastAliveAt — the criterion is whether this absence exceeded 5 min
    const shouldRecheck = awayLongEnough();
    startAliveHeartbeat();
    try {
      await resumeCashuSubscriptions();
      if (disposed || paused) return;
      // An online transition during mobile freeze emits no 'online' event, so we
      // must retry watcher enable on resume to actually close the gap (idempotent
      // via the watchersEnabled guard; re-schedules a retry if still offline).
      enableCashuWatchers().catch((e) =>
        console.error("[Resume] watcher enable failed:", e)
      );
      // Backfill after a long absence only (same threshold as the recheck): avoids a
      // network burst on every short transition. Activate always syncs.
      if (shouldRecheck) void syncOnchainDeposits();
      // recheck (restart watcher → re-verify all pending quotes) runs only on an
      // absence >5min: this drops the burst of full rechecks on every short
      // transition; short-absence gaps are covered by subscription resume + bridge
      // push. Note: on a resume that went through pause, the enable above may not
      // have set the flag yet, so recheck can be a no-op — but enable itself
      // re-subscribes all pending, so the result is equivalent. recheck's real path
      // is a freeze return that woke without a pause event (flag left true).
      if (shouldRecheck) {
        recheckCashuPendingMintQuotes().catch((e) =>
          console.error("[Resume] recheck quotes failed:", e)
        );
      }
    } catch {
      /* ignore if not initialized */
    }
    if (disposed || paused) return;
    exchangeRateService.refreshIfStale().catch(() => {});

    // Resume TLS monitoring — the timer stopped in onPause. The sweep path does one
    // immediate sweep then restarts the timer (self-stops at pending 0). Idempotent.
    startTransferMonitor();

    // Restart the Nostr incoming watcher (the key may have changed)
    getNostrIncomingWatcher().stop();
    getNostrIncomingWatcher().start(derivePublicKey(nostrPrivateKeyHex));
  };

  const onPause = async () => {
    if (disposed) return;
    paused = true;
    // Stop before the cashu await — a later-resolving pause must not run after a resume's start.
    getNpubcashWatcher().stop();
    // Record the background-entry time as the final mark, then stop the heartbeat —
    // the ensuing absence becomes exactly the gap from lastAliveAt.
    markAlive();
    stopAliveHeartbeat();
    try {
      await pauseCashuSubscriptions();
    } catch {
      /* ignore if not initialized */
    }
    if (disposed || !paused) return;
    // Stop TLS monitoring — previously the 30s polling kept running in the background.
    stopTransferMonitor();
    // Flush counters — persist at pause too, not just on pagehide
    void flushNetCounters();
  };

  // Clean up resources on registration swap (re-unlock) or lock — prevents the
  // previous bootstrap's flusher/polling/subscription/health-check timers from
  // leaking across generations.
  const dispose = () => {
    disposed = true;
    paused = true;
    if (netCounterFlusherStop) {
      netCounterFlusherStop();
      netCounterFlusherStop = null;
    }
    if (mintReconnectStop) {
      mintReconnectStop();
      mintReconnectStop = null;
    }
    stopAliveHeartbeat();
    stopTransferMonitor();
    if (onchainReceiveStop) {
      onchainReceiveStop();
      onchainReceiveStop = null;
    }
    if (transferSweepWiringStop) {
      transferSweepWiringStop();
    }
    getNostrIncomingWatcher().stop();
    getNpubcashWatcher().stop();
    void nostrGateway.disconnect();
    return getNpubcashWatcher().waitForIdle();
  };

  return { activate, onResume, onPause, dispose };
}
