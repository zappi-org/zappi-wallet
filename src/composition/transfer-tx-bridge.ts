/**
 * TransferTxBridge — TransferLifecycleService의 이벤트를 TransactionRepository에 동기화
 *
 * TLS는 Transfer 생명주기를 관리하고, 이 Bridge가 거래내역을 생성/업데이트함.
 *
 * 처리 흐름:
 * - transfer:phase-changed → 'submitted' (outgoing): Pending Transaction 생성
 * - transfer:settled → Transaction 업데이트 (completed)
 * - transfer:reclaimed → Transaction 업데이트 (reclaimed)
 */

import type { EventBus } from "@/core/events/event-bus";
import type { TransactionRepository } from "@/core/ports/driven/transaction.repository.port";
import {
  createTransaction,
  failTransaction,
  isReclaimableSend,
  settleAsDelivered,
  settleAsReclaimed,
} from "@/core/domain/transaction";
import type { PendingTransfer } from "@/core/domain/pending-transfer";
import { sat } from "@/core/domain/amount";
import { buildOnchainSendMetadata } from "@/core/domain/onchain-send";

export interface TransferTxBridgeDeps {
  eventBus: EventBus;
  txRepo: TransactionRepository;
  triggerTxRefresh?: () => void;
}

/**
 * Token 문자열에서 prefix 제거한 raw token 추출 (비교용)
 */
function normalizeTokenForComparison(token: string): string {
  if (token.startsWith("cashuA")) return token.slice(6);
  if (token.startsWith("cashuB")) return token.slice(6);
  return token;
}

/**
 * Transfer의 transportRef에서 amount를 추출
 */
function extractAmountFromTransfer(transfer: PendingTransfer): number {
  if (transfer.amount != null) {
    return transfer.amount;
  }

  const ref = transfer.transportRef as
    | {
        amount?: number;
        token?: string;
        operationId?: string;
      }
    | undefined;

  if (ref?.amount) {
    return ref.amount;
  }
  console.warn(
    "[TransferTxBridge] Could not extract amount from transfer:",
    transfer.id
  );
  return 0;
}

/**
 * Incoming token이 수령되면, 동일한 token을 가진 pending send를 찾아 claimed로 업데이트
 */
async function updatePendingSendIfMatched(
  txRepo: TransactionRepository,
  receivedToken: string,
  receivedTxId: string
): Promise<void> {
  try {
    // 1. 모든 pending send 조회 (unclaimed 상태)
    const pendingSends = await txRepo.list({
      status: "pending",
      outcome: "unclaimed",
      direction: "send",
    });

    if (pendingSends.length === 0) return;

    const normalizedReceived = normalizeTokenForComparison(receivedToken);

    // 2. token이 일치하는 pending send 찾기
    for (const pendingTx of pendingSends) {
      const pendingToken = pendingTx.metadata?.token as string | undefined;
      if (!pendingToken) continue;

      const normalizedPending = normalizeTokenForComparison(pendingToken);

      if (normalizedPending === normalizedReceived) {
        console.log(
          "[TransferTxBridge] Found matching pending send:",
          pendingTx.id
        );

        // 3. pending send를 claimed 상태로 업데이트
        const claimedTx = {
          ...settleAsDelivered(pendingTx),
          metadata: {
            ...pendingTx.metadata,
            tokenState: "spent",
            // The receive row that claimed this send. Rows resolve it with
            // transactionById.get(), so it must be a tx id — and it must sit in
            // metadata, the only channel repo.update() persists it through.
            linkedTxId: receivedTxId,
          },
        };

        await txRepo.update(pendingTx.id, claimedTx);
        console.log(
          "[TransferTxBridge] Pending send marked as claimed:",
          pendingTx.id
        );
      }
    }
  } catch (error) {
    console.error("[TransferTxBridge] Failed to update pending send:", error);
  }
}

/**
 * Transfer의 transportRef에서 mint URL을 추출
 */
/** Onchain transfers are identified by ref.type ("onchain-melt"), never by ref.protocol. */
function isOnchainTransfer(transfer: PendingTransfer): boolean {
  const ref = transfer.transportRef as { type?: string } | undefined;
  return ref?.type?.split("-")[0] === "onchain";
}

interface OnchainRef {
  quoteId?: string;
  operationId?: string;
  address?: string;
  mintUrl?: string;
  feeId?: number;
  feeReserve?: number;
  destination?: string;
  memo?: string;
  outpoint?: string;
  txid?: string;
  effectiveFee?: number;
}

function extractMintFromTransfer(transfer: PendingTransfer): string {
  const ref = transfer.transportRef as
    | {
        mintUrl?: string;
        accountId?: string;
      }
    | undefined;

  return ref?.mintUrl || ref?.accountId || "unknown";
}

export function connectTransferTxBridge(
  deps: TransferTxBridgeDeps
): (() => void) & { waitForIdle(): Promise<void> } {
  const unsubscribers: (() => void)[] = [];
  const pendingWrites = new Set<Promise<void>>();
  // EventBus.emit is synchronous; retain asynchronous handlers so logout can
  // finish writes already dispatched before clearing their destination tables.
  const on: EventBus["on"] = (type, handler) =>
    deps.eventBus.on(type, (event) => {
      const task = Promise.resolve(handler(event));
      pendingWrites.add(task);
      void task.then(
        () => pendingWrites.delete(task),
        () => pendingWrites.delete(task),
      );
      return task;
    });

  // 1. Submitted → Pending Transaction 생성
  unsubscribers.push(
    on("transfer:submitted", async (event) => {
      const { transfer } = event.payload;

      // 이미 생성된 Transaction이 있는지 확인 (중복 방지)
      try {
        const existing = await deps.txRepo.getById(transfer.txId);
        if (existing) {
          return;
        }
      } catch {
        // continue
      }

      const amount = extractAmountFromTransfer(transfer);
      const mint = extractMintFromTransfer(transfer);

      const ref = transfer.transportRef as { type?: string; protocol?: string };
      const protocol = ref?.protocol || ref?.type?.split("-")[0];

      // Outgoing: submitted/settled 모두 처리
      if (transfer.direction === "outgoing") {
        try {
          if (isOnchainTransfer(transfer)) {
            // Onchain send: the fee is a reserve until the melt reports the real fee.
            const onchainRef = transfer.transportRef as OnchainRef;
            const baseTx = createTransaction({
              id: transfer.txId,
              direction: "send",
              method: "onchain",
              protocol: "onchain",
              amount: sat(amount),
              accountId: onchainRef.mintUrl || mint,
              ...(onchainRef.feeReserve != null
                ? { fee: { quoted: sat(onchainRef.feeReserve) } }
                : {}),
              ...(onchainRef.memo ? { memo: onchainRef.memo } : {}),
              metadata: {
                ...buildOnchainSendMetadata({
                  address: onchainRef.address ?? "",
                  quoteId: onchainRef.quoteId ?? "",
                  feeId: onchainRef.feeId ?? 0,
                }),
                operationId: onchainRef.operationId,
                ...(onchainRef.destination
                  ? { destination: onchainRef.destination }
                  : {}),
                direction: transfer.direction,
              },
            });
            const tx =
              transfer.phase === "settled" ? settleAsDelivered(baseTx) : baseTx;
            await deps.txRepo.save(tx);
            deps.triggerTxRefresh?.();
          } else if (protocol === "bolt11") {
            //bolt11 outgoing send
            const bolt11Ref = transfer.transportRef as
              | {
                  operationId?: string;
                  request?: string;
                  preimage?: string;
                  feeReserve?: number;
                  effectiveFee?: number;
                  destination?: string;
                  memo?: string;
                }
              | undefined;
            const baseTx = createTransaction({
              id: transfer.txId,
              direction: "send",
              method: "cashu:lightning",
              protocol: "bolt11",
              amount: sat(amount),
              accountId: mint,
              fee:
                bolt11Ref?.effectiveFee != null
                  ? {
                      quoted: sat(bolt11Ref.feeReserve ?? 0),
                      effective: sat(bolt11Ref.effectiveFee),
                    }
                  : bolt11Ref?.feeReserve != null
                  ? { quoted: sat(bolt11Ref.feeReserve) }
                  : undefined,
              ...(bolt11Ref?.memo ? { memo: bolt11Ref.memo } : {}),
              metadata: {
                operationId: bolt11Ref?.operationId,
                bolt11: bolt11Ref?.request,
                preimage: bolt11Ref?.preimage,
                // The human target — the detail's 받는이 row reads this.
                ...(bolt11Ref?.destination ? { destination: bolt11Ref.destination } : {}),
                direction: transfer.direction,
              },
            });
            const tx =
              transfer.phase === "settled" ? settleAsDelivered(baseTx) : baseTx;
            await deps.txRepo.save(tx);
            deps.triggerTxRefresh?.();
          } else {
            // Pending 상태의 Transaction 생성 (outcome: 'unclaimed'로 설정)
            const ecashRef = transfer.transportRef as
              | {
                  token?: string
                  fee?: number
                  operationId?: string
                  memo?: string
                }
              | undefined;
            const baseTx = createTransaction({
              id: transfer.txId,
              direction: "send",
              method: "ecash",
              protocol: "cashu-token",
              amount: sat(amount),
              accountId: mint,
              outcome: "unclaimed", // ← 이캐시 탭에서 "대기중"으로 표시되려면 필요!
              ...(ecashRef?.fee != null
                ? { fee: { quoted: sat(ecashRef.fee) } }
                : {}),
              // Recipient-claim toast and receipt/detail views read tx.memo directly.
              ...(ecashRef?.memo ? { memo: ecashRef.memo } : {}),
              metadata: {
                // Reclaim cancels the coco send op via this id (rollback → returns
                // proofs, no false claim). token stays as display/legacy fallback.
                operationId: ecashRef?.operationId,
                token: ecashRef?.token,
                tokenState: "unspent", // ← list() 필터에서 필요!
                direction: transfer.direction,
              },
            });
            const tx =
              transfer.phase === "settled" ? settleAsDelivered(baseTx) : baseTx;
            await deps.txRepo.save(tx);
            deps.triggerTxRefresh?.();
          }
        } catch (error) {
          console.error(
            "[TransferTxBridge] Failed to create pending transaction:",
            error
          );
        }
      }

      // Incoming: pending TX 생성 (mint-quote-observer가 나중에 settle)
      if (transfer.direction === "incoming") {
        try {
          if (protocol === "bolt11") {
            const bolt11Ref = transfer.transportRef as
              | { quoteId?: string; request?: string }
              | undefined;
            const baseTx = createTransaction({
              id: transfer.txId,
              direction: "receive",
              method: "cashu:lightning",
              protocol: "bolt11",
              amount: sat(amount),
              accountId: mint,
              metadata: {
                quoteId: bolt11Ref?.quoteId,
                bolt11: bolt11Ref?.request,
                direction: transfer.direction,
              },
            });
            await deps.txRepo.save(baseTx);
            deps.triggerTxRefresh?.();
          }
          // ecash incoming은 필요 시 추가
        } catch (error) {
          console.error(
            "[TransferTxBridge] Failed to create incoming transaction:",
            error
          );
        }
      }
    })
  );
  // 2. Settled → 기존 Transaction 업데이트 (또는 incoming이면 새로 생성)
  unsubscribers.push(
    on("transfer:settled", async (event) => {
      const transfer = event.payload.transfer;

      try {
        // 기존 Transaction 찾기
        let tx = await deps.txRepo.getById(transfer.txId);

        if (tx) {
          // 기존 것 업데이트
          if (transfer.direction === "incoming") {
            tx = settleAsDelivered(tx);
          } else {
            // outgoing이 settled면 = 상대방이 받음 (claimed)]
            if (isOnchainTransfer(transfer)) {
              // An already-settled onchain tx is re-stamped: the settle carries the
              // txid that creation could not know.
              const onchainRef = transfer.transportRef as OnchainRef;
              tx = {
                ...settleAsDelivered(tx),
                ...(onchainRef.effectiveFee != null && tx.fee
                  ? {
                      fee: {
                        quoted: tx.fee.quoted,
                        effective: sat(onchainRef.effectiveFee),
                      },
                    }
                  : {}),
                metadata: {
                  ...tx.metadata,
                  ...(onchainRef.txid && { txid: onchainRef.txid }),
                  ...(onchainRef.outpoint && { outpoint: onchainRef.outpoint }),
                  ...(onchainRef.effectiveFee != null && {
                    feeSats: onchainRef.effectiveFee,
                  }),
                },
              };
            } else if (tx.protocol === "bolt11") {
              const ref = transfer.transportRef as
                | { preimage?: string; effectiveFee?: number }
                | undefined;
              const feeUpdate =
                ref?.effectiveFee != null && tx.fee
                  ? {
                      fee: {
                        quoted: tx.fee.quoted,
                        effective: sat(ref.effectiveFee),
                      },
                    }
                  : {};
              tx = {
                ...settleAsDelivered(tx),
                ...feeUpdate,
                metadata: {
                  ...tx.metadata,
                  ...(ref?.preimage && { preimage: ref.preimage }),
                },
              };
            } else {
              // A settled ecash send is terminal: a reclaim spends the same
              // proofs a claim does, so a late poll can report 'settled' for
              // money that came back to us. Never relabel it as claimed.
              // (bolt11 above is exempt — its settle still carries fee/preimage.)
              if (tx.status === "settled") {
                return;
              }
              tx = {
                ...settleAsDelivered(tx),
                metadata: {
                  ...tx.metadata,
                  tokenState: "spent", // ← 업데이트!
                },
              };
            }
          }
          await deps.txRepo.update(transfer.txId, tx);
          console.log("[TransferTxBridge] Transaction settled:", transfer.txId);
          deps.triggerTxRefresh?.();
        } else if (isOnchainTransfer(transfer)) {
          const onchainRef = transfer.transportRef as OnchainRef;
          const onchainTx = createTransaction({
            id: transfer.txId,
            direction: "send",
            method: "onchain",
            protocol: "onchain",
            amount: sat(extractAmountFromTransfer(transfer)),
            accountId: onchainRef.mintUrl || extractMintFromTransfer(transfer),
            ...(onchainRef.feeReserve != null
              ? {
                  fee: {
                    quoted: sat(onchainRef.feeReserve),
                    ...(onchainRef.effectiveFee != null && {
                      effective: sat(onchainRef.effectiveFee),
                    }),
                  },
                }
              : {}),
            ...(onchainRef.memo ? { memo: onchainRef.memo } : {}),
            metadata: {
              ...buildOnchainSendMetadata({
                address: onchainRef.address ?? "",
                quoteId: onchainRef.quoteId ?? "",
                feeId: onchainRef.feeId ?? 0,
                feeSats: onchainRef.effectiveFee,
              }),
              operationId: onchainRef.operationId,
              ...(onchainRef.txid && { txid: onchainRef.txid }),
              ...(onchainRef.outpoint && { outpoint: onchainRef.outpoint }),
              direction: transfer.direction,
            },
          });
          await deps.txRepo.save(settleAsDelivered(onchainTx));
          deps.triggerTxRefresh?.();
        } else {
          // Transaction이 없으면 새로 생성 (incoming ecash 등록 시

          const amount = extractAmountFromTransfer(transfer);
          const mint = extractMintFromTransfer(transfer);

          const recvMemo = (transfer.transportRef as { memo?: string } | undefined)?.memo;

          //check true protocol
          const ref = transfer.transportRef as
            | { type?: string; protocol?: string }
            | undefined;
          const protocol = ref?.protocol || ref?.type?.split("-")[0] || "ecash";

          let method: string;
          let proto: string;
          let metadata: Record<string, unknown>;

          if (protocol === "bolt11") {
            //bolt11 fallback
            method = "cashu:lightning";
            proto = "bolt11";
            const ref = transfer.transportRef as
              | { operationId?: string; request?: string; preimage?: string }
              | undefined;
            metadata = {
              operationId: ref?.operationId,
              // lightning-address(npubcash) 입금은 인보이스/preimage가 없음 —
              // 없으면 키 자체를 남기지 않는다.
              ...(ref?.request ? { bolt11: ref.request } : {}),
              direction: transfer.direction,
              ...(ref?.preimage && { preimage: ref.preimage }),
            };
          } else {
            //ecash fallback
            method = "ecash";
            proto = "cashu-token";
            const transportRef = transfer.transportRef as
              | {
                  content?: string;
                  token?: string;
                  fee?: number;
                  receivedAmount?: number;
                  memo?: string;
                }
              | undefined;
            const tokenContent = transportRef?.token ?? transportRef?.content;
            metadata = {
              token: tokenContent,
              tokenState: "spent",
              direction: transfer.direction,
            };
          }

          // incoming ecash 등록: receive 방향, settled 상태로 바로 생성

          const ecashRef = transfer.transportRef as
            | { fee?: number; receivedAmount?: number }
            | undefined;
          const effectiveFee = ecashRef?.fee;

          const newTx = createTransaction({
            id: transfer.txId,
            direction: transfer.direction === "outgoing" ? "send" : "receive",
            method,
            protocol: proto,
            amount: sat(amount),
            accountId: mint,
            outcome: transfer.direction === "incoming" ? "claimed" : undefined,
            ...(recvMemo ? { memo: recvMemo } : {}),
            ...(effectiveFee && effectiveFee > 0
              ? { fee: { quoted: sat(0), effective: sat(effectiveFee) } }
              : {}),
            metadata,
          });

          // incoming이면 이미 settled 상태이므로 completedAt 설정
          const settledTx =
            transfer.direction === "incoming"
              ? {
                  ...newTx,
                  status: "settled" as const,
                  completedAt: Date.now(),
                }
              : settleAsDelivered(newTx);

          await deps.txRepo.save(settledTx);
          deps.triggerTxRefresh?.();
        }

        // Incoming token이 수령되면, 동일한 token을 가진 pending send가 있는지 확인하고 업데이트
        if (transfer.direction === "incoming") {
          const ref = transfer.transportRef as
            | { content?: string; token?: string }
            | undefined;
          const receivedToken = ref?.token ?? ref?.content;
          if (receivedToken) {
            await updatePendingSendIfMatched(
              deps.txRepo,
              receivedToken,
              transfer.txId
            );
            deps.triggerTxRefresh?.();
          }
        }
      } catch (error) {
        console.error(
          "[TransferTxBridge] Failed to settle transaction:",
          error
        );
      }
    })
  );

  // 3. Reclaimed → Transaction을 reclaimed로 업데이트
  unsubscribers.push(
    on("transfer:reclaimed", async (event) => {
      const transfer = event.payload.transfer;

      // An onchain melt can never be reclaimed; never run ecash relabelling on it.
      if (isOnchainTransfer(transfer)) return;

      try {
        const tx = await deps.txRepo.getById(transfer.txId);
        if (!tx) {
          console.warn(
            "[TransferTxBridge] Transaction not found for reclaimed transfer:",
            transfer.txId
          );
          return;
        }

        // Only a send still awaiting claim can be reclaimed. A late or duplicate
        // event must never relabel a send the recipient actually claimed — the
        // same rule ReclaimService.markSendReclaimed enforces. On the normal
        // path that service already wrote this exact state and the guard skips.
        if (!isReclaimableSend(tx)) {
          return;
        }

        const reclaimedTx = {
          ...settleAsReclaimed(tx),
          metadata: {
            ...tx.metadata,
            tokenState: "spent", // ← reclaim도 spent로 처리
          },
        };
        await deps.txRepo.update(transfer.txId, reclaimedTx);
        console.log("[TransferTxBridge] Transaction reclaimed:", transfer.txId);
        deps.triggerTxRefresh?.();
      } catch (error) {
        console.error(
          "[TransferTxBridge] Failed to reclaim transaction:",
          error
        );
      }
    })
  );

  // 4. Failed → Transaction을 failed로 업데이트
  unsubscribers.push(
    on("transfer:failed", async (event) => {
      const transfer = event.payload.transfer;

      try {
        let tx = await deps.txRepo.getById(transfer.txId);
        if (!tx) {
          // TX 없으면 새로 생성 (fallback)
          const amount = extractAmountFromTransfer(transfer);
          const mint = extractMintFromTransfer(transfer);
          const ref = transfer.transportRef as
            | { type?: string; protocol?: string }
            | undefined;
          const protocol = ref?.protocol || ref?.type?.split("-")[0] || "ecash";

          let method: string;
          let proto: string;
          let metadata: Record<string, unknown>;

          if (isOnchainTransfer(transfer)) {
            const onchainRef = transfer.transportRef as OnchainRef;
            method = "onchain";
            proto = "onchain";
            metadata = {
              ...buildOnchainSendMetadata({
                address: onchainRef.address ?? "",
                quoteId: onchainRef.quoteId ?? "",
                feeId: onchainRef.feeId ?? 0,
              }),
              operationId: onchainRef.operationId,
              direction: transfer.direction,
            };
          } else if (protocol === "bolt11") {
            method = "cashu:lightning";
            proto = "bolt11";
            metadata = {
              operationId: (transfer.transportRef as { operationId?: string })
                ?.operationId,
              bolt11: (transfer.transportRef as { request?: string })?.request,
              direction: transfer.direction,
            };
          } else {
            method = "ecash";
            proto = "cashu-token";
            const transportRef = transfer.transportRef as
              | { content?: string; token?: string }
              | undefined;
            const tokenContent = transportRef?.token ?? transportRef?.content;
            metadata = {
              token: tokenContent,
              direction: transfer.direction,
            };
          }

          const baseTx = createTransaction({
            id: transfer.txId,
            direction: "send",
            method,
            protocol: proto,
            amount: sat(amount),
            accountId: mint,
            metadata,
          });
          tx = failTransaction(baseTx, event.payload.reason);
          await deps.txRepo.save(tx);
          console.log(
            "[TransferTxBridge] Transaction created for failed:",
            transfer.txId
          );
        } else {
          // A late/duplicate transfer:failed must not clobber a tx that already
          // settled successfully (reclaimed/claimed/settled) — the failure is
          // stale. A genuinely-failing tx is still 'pending' at this point.
          if (tx.status === "settled") {
            return;
          }
          const failedTx = failTransaction(tx, event.payload.reason);
          await deps.txRepo.update(transfer.txId, failedTx);
          console.log("[TransferTxBridge] Transaction failed:", transfer.txId);
        }
        deps.triggerTxRefresh?.();
      } catch (error) {
        console.error(
          "[TransferTxBridge] Failed to mark transaction as failed:",
          error
        );
      }
    })
  );

  const disconnect = () => {
    for (const unsub of unsubscribers) {
      unsub();
    }
  };
  return Object.assign(disconnect, {
    async waitForIdle(): Promise<void> {
      while (pendingWrites.size) await Promise.all([...pendingWrites]);
    },
  });
}
