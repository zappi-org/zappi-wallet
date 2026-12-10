import { describe, it, expect, vi } from "vitest";
import { connectTransferTxBridge } from "@/composition/transfer-tx-bridge";
import type { EventBus } from "@/core/events/event-bus";
import type { TransactionRepository } from "@/core/ports/driven/transaction.repository.port";
import { sat } from "@/core/domain/amount";
import { isReclaimableSend } from "@/core/domain/transaction";

describe("TransferTxBridge - bolt 11 outgoing fee", () => {
  it("records both quoted and effective fee when effectiveFee is present", async () => {
    const mockTransfer = {
      id: "transfer-1",
      txId: "tx-1",
      direction: "outgoing",
      phase: "settled",
      finality: "immediate",
      onExpiry: "fail",
      amount: 10000,
      transportRef: {
        type: "bolt11-melt",
        feeReserve: 150,
        effectiveFee: 120,
        operationId: "op-1",
        request: "lnbc...",
        preimage: "preimage-abc",
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const mockTxRepo = {
      getById: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockResolvedValue(undefined),
    };

    const mockEventBus = {
      on: vi.fn((event, handler) => {
        if (event === "transfer:submitted") {
          handler({ payload: { transfer: mockTransfer } });
        }
        return () => {};
      }),
    };
    connectTransferTxBridge({
      eventBus: mockEventBus as unknown as EventBus,
      txRepo: mockTxRepo as unknown as TransactionRepository,
    });

    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.save).toHaveBeenCalledOnce();
    const savedTx = mockTxRepo.save.mock.calls[0][0];

    expect(savedTx.fee).toEqual({
      quoted: { value: 150n, unit: "sat" },
      effective: { value: 120n, unit: "sat" },
    });
    expect(savedTx.status).toBe("settled");
  });

  it("records only quoted fee when effective is absent (in_transit)", async () => {
    const mockTransfer = {
      id: "transfer-1",
      txId: "tx-1",
      direction: "outgoing",
      phase: "in_transit",
      finality: "immediate",
      onExpiry: "fail",
      amount: 10000,
      transportRef: {
        type: "bolt11-melt",
        feeReserve: 150,
        operationId: "op-1",
        request: "lnbc...",
        preimage: "preimage-abc",
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const mockTxRepo = {
      getById: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockResolvedValue(undefined),
    };

    const mockEventBus = {
      on: vi.fn((event, handler) => {
        if (event === "transfer:submitted") {
          handler({ payload: { transfer: mockTransfer } });
        }
        return () => {};
      }),
    };

    connectTransferTxBridge({
      eventBus: mockEventBus as unknown as EventBus,
      txRepo: mockTxRepo as unknown as TransactionRepository,
    });

    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.save).toHaveBeenCalledOnce();
    const savedTx = mockTxRepo.save.mock.calls[0][0];

    expect(savedTx.fee).toEqual({
      quoted: { value: 150n, unit: "sat" },
    });

    expect(savedTx.status).toBe("pending");
  });
});

describe("TransferTxBridge - incoming ecash fee", () => {
  it("records effective fee when incoming ecash redeem has a swap fee", async () => {
    const mockTransfer = {
      id: "transfer-incoming",
      txId: "tx-incoming",
      direction: "incoming",
      phase: "settled",
      finality: "deferred",
      onExpiry: "expire",
      amount: 5002, // gross amount (proof total)
      transportRef: {
        type: "nostr-giftwrap",
        protocol: "ecash",
        token: "cashuAeyJ0b2tlbiI6...",
        fee: 2,
        receivedAmount: 5000, // net received amount
        mintUrl: "https://mint.test",
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const mockTxRepo = {
      getById: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockResolvedValue(undefined),
    };

    const mockEventBus = {
      on: vi.fn((event, handler) => {
        if (event === "transfer:settled") {
          handler({ payload: { transfer: mockTransfer } });
        }
        return () => {};
      }),
    };

    connectTransferTxBridge({
      eventBus: mockEventBus as unknown as EventBus,
      txRepo: mockTxRepo as unknown as TransactionRepository,
    });

    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.save).toHaveBeenCalledOnce();
    const savedTx = mockTxRepo.save.mock.calls[0][0];

    expect(savedTx.direction).toBe("receive");
    expect(savedTx.status).toBe("settled");
    // history stores gross (token face value); fee is shown separately
    expect(savedTx.amount).toEqual({ value: 5002n, unit: "sat" });
    expect(savedTx.fee).toEqual({
      quoted: { value: 0n, unit: "sat" },
      effective: { value: 2n, unit: "sat" },
    });
  });

  it("does not record fee when incoming ecash redeem has zero fee", async () => {
    const mockTransfer = {
      id: "transfer-incoming-no-fee",
      txId: "tx-incoming-no-fee",
      direction: "incoming",
      phase: "settled",
      finality: "deferred",
      onExpiry: "expire",
      amount: 5000,
      transportRef: {
        type: "nostr-giftwrap",
        protocol: "ecash",
        token: "cashuAeyJ0b2tlbiI6...",
        fee: 0,
        mintUrl: "https://mint.test",
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const mockTxRepo = {
      getById: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockResolvedValue(undefined),
    };

    const mockEventBus = {
      on: vi.fn((event, handler) => {
        if (event === "transfer:settled") {
          handler({ payload: { transfer: mockTransfer } });
        }
        return () => {};
      }),
    };

    connectTransferTxBridge({
      eventBus: mockEventBus as unknown as EventBus,
      txRepo: mockTxRepo as unknown as TransactionRepository,
    });

    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.save).toHaveBeenCalledOnce();
    const savedTx = mockTxRepo.save.mock.calls[0][0];

    expect(savedTx.fee).toBeUndefined();
    expect(savedTx.amount).toEqual({ value: 5000n, unit: "sat" });
  });
});

describe("TransferTxBridge - ecash outgoing memo", () => {
  it("persists memo from transportRef onto the created transaction (direct-transfer send)", async () => {
    const mockTransfer = {
      id: "transfer-memo",
      txId: "tx-memo",
      direction: "outgoing",
      phase: "submitted",
      finality: "deferred",
      onExpiry: "reclaim",
      amount: 1000,
      transportRef: {
        type: "cashu-token",
        token: "cashuAtest",
        operationId: "op-memo",
        memo: "for coffee",
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const mockTxRepo = {
      getById: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockResolvedValue(undefined),
    };

    const mockEventBus = {
      on: vi.fn((event, handler) => {
        if (event === "transfer:submitted") {
          handler({ payload: { transfer: mockTransfer } });
        }
        return () => {};
      }),
    };

    connectTransferTxBridge({
      eventBus: mockEventBus as unknown as EventBus,
      txRepo: mockTxRepo as unknown as TransactionRepository,
    });

    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.save).toHaveBeenCalledOnce();
    const savedTx = mockTxRepo.save.mock.calls[0][0];
    expect(savedTx.memo).toBe("for coffee");
    // Reclaim cancels the coco send op through this id — without it, reclaim
    // falls back to self-redeeming the token and the send looks claimed.
    expect(savedTx.metadata.operationId).toBe("op-memo");
  });

  it("omits memo when transportRef has none", async () => {
    const mockTransfer = {
      id: "transfer-nomemo",
      txId: "tx-nomemo",
      direction: "outgoing",
      phase: "submitted",
      finality: "deferred",
      onExpiry: "reclaim",
      amount: 1000,
      transportRef: {
        type: "cashu-token",
        token: "cashuAtest",
        operationId: "op-nomemo",
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const mockTxRepo = {
      getById: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockResolvedValue(undefined),
    };

    const mockEventBus = {
      on: vi.fn((event, handler) => {
        if (event === "transfer:submitted") {
          handler({ payload: { transfer: mockTransfer } });
        }
        return () => {};
      }),
    };

    connectTransferTxBridge({
      eventBus: mockEventBus as unknown as EventBus,
      txRepo: mockTxRepo as unknown as TransactionRepository,
    });

    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.save).toHaveBeenCalledOnce();
    const savedTx = mockTxRepo.save.mock.calls[0][0];
    expect(savedTx.memo).toBeUndefined();
  });
});

/**
 * refresh-emission contract
 *
 * If this bridge mutates the tx-history DB without firing triggerTxRefresh, the
 * UI can't reflect money-state changes until the next manual refresh. Pins that
 * each lifecycle event fires refresh after the DB write.
 */
describe("TransferTxBridge - refresh emission contract", () => {
  function makeBridge(opts: {
    event: string;
    transfer: Record<string, unknown>;
    reason?: string;
    existingTx?: Record<string, unknown> | null;
    pendingSends?: Record<string, unknown>[];
  }) {
    const triggerTxRefresh = vi.fn();
    const mockTxRepo = {
      getById: vi.fn().mockResolvedValue(opts.existingTx ?? null),
      save: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
      list: vi.fn().mockResolvedValue(opts.pendingSends ?? []),
    };
    const mockEventBus = {
      on: vi.fn((event, handler) => {
        if (event === opts.event) {
          handler({ payload: { transfer: opts.transfer, reason: opts.reason } });
        }
        return () => {};
      }),
    };
    connectTransferTxBridge({
      eventBus: mockEventBus as unknown as EventBus,
      txRepo: mockTxRepo as unknown as TransactionRepository,
      triggerTxRefresh,
    });
    return { triggerTxRefresh, mockTxRepo };
  }

  const baseTransfer = {
    id: "transfer-r1",
    txId: "tx-r1",
    direction: "outgoing",
    phase: "submitted",
    amount: 1000,
    transportRef: { type: "cashu-token", token: "cashuAtest" },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  it("transfer:submitted → fires refresh after saving pending TX", async () => {
    const { triggerTxRefresh, mockTxRepo } = makeBridge({
      event: "transfer:submitted",
      transfer: baseTransfer,
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.save).toHaveBeenCalledOnce();
    expect(triggerTxRefresh).toHaveBeenCalledOnce();
  });

  it("transfer:submitted duplicate (existing TX) → no save and no refresh", async () => {
    const { triggerTxRefresh, mockTxRepo } = makeBridge({
      event: "transfer:submitted",
      transfer: baseTransfer,
      existingTx: { id: "tx-r1", status: "pending" },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.save).not.toHaveBeenCalled();
    expect(triggerTxRefresh).not.toHaveBeenCalled();
  });

  it("transfer:settled (existing TX) → fires refresh after claimed update", async () => {
    const { triggerTxRefresh, mockTxRepo } = makeBridge({
      event: "transfer:settled",
      transfer: { ...baseTransfer, phase: "settled" },
      existingTx: {
        id: "tx-r1",
        status: "pending",
        protocol: "cashu-token",
        metadata: {},
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.update).toHaveBeenCalledWith(
      "tx-r1",
      expect.objectContaining({ status: "settled", outcome: "claimed" }),
    );
    expect(triggerTxRefresh).toHaveBeenCalled();
  });

  it("transfer:reclaimed → fires refresh after reclaimed update", async () => {
    const { triggerTxRefresh, mockTxRepo } = makeBridge({
      event: "transfer:reclaimed",
      transfer: baseTransfer,
      existingTx: {
        id: "tx-r1",
        direction: "send",
        status: "pending",
        outcome: "unclaimed",
        metadata: { tokenState: "unspent" },
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.update).toHaveBeenCalledWith(
      "tx-r1",
      expect.objectContaining({
        status: "settled",
        outcome: "reclaimed",
        completedAt: expect.any(Number),
        metadata: expect.objectContaining({ tokenState: "spent" }),
      }),
    );
    expect(triggerTxRefresh).toHaveBeenCalledOnce();
  });

  // A reclaim only applies to a send still awaiting claim. A late or duplicate
  // event on a send the recipient actually took would tell the user the money
  // came back when it did not.
  it("transfer:reclaimed must not relabel an already-claimed send", async () => {
    const { triggerTxRefresh, mockTxRepo } = makeBridge({
      event: "transfer:reclaimed",
      transfer: baseTransfer,
      existingTx: {
        id: "tx-r1",
        direction: "send",
        status: "settled",
        outcome: "claimed",
        completedAt: 1_000,
        metadata: { tokenState: "spent" },
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.update).not.toHaveBeenCalled();
    expect(triggerTxRefresh).not.toHaveBeenCalled();
  });

  // The normal ordering: send-token-observer's markSendReclaimed settles the tx
  // first, so this event arrives on an already-reclaimed row — nothing to redo.
  it("transfer:reclaimed is a no-op once the tx is already reclaimed", async () => {
    const { triggerTxRefresh, mockTxRepo } = makeBridge({
      event: "transfer:reclaimed",
      transfer: baseTransfer,
      existingTx: {
        id: "tx-r1",
        direction: "send",
        status: "settled",
        outcome: "reclaimed",
        completedAt: 1_000,
        metadata: { tokenState: "spent" },
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.update).not.toHaveBeenCalled();
    expect(triggerTxRefresh).not.toHaveBeenCalled();
  });

  // An incoming token that matches our own pending send closes that send as
  // claimed and links it to the receive row — by tx id, which is what the row
  // components look up.
  it("incoming token match links the closed send to the receive tx id", async () => {
    const { mockTxRepo } = makeBridge({
      event: "transfer:settled",
      transfer: {
        ...baseTransfer,
        txId: "rx-1",
        direction: "incoming",
        phase: "settled",
        transportRef: { type: "cashu-token", token: "cashuAtest" },
      },
      pendingSends: [
        {
          id: "send-1",
          direction: "send",
          status: "pending",
          outcome: "unclaimed",
          metadata: { token: "cashuAtest", tokenState: "unspent" },
        },
      ],
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.update).toHaveBeenCalledWith(
      "send-1",
      expect.objectContaining({
        status: "settled",
        outcome: "claimed",
        completedAt: expect.any(Number),
        metadata: expect.objectContaining({
          tokenState: "spent",
          linkedTxId: "rx-1",
        }),
      }),
    );
  });

  it("transfer:failed (existing TX) → fires refresh after failed update (+reason preserved)", async () => {
    const { triggerTxRefresh, mockTxRepo } = makeBridge({
      event: "transfer:failed",
      transfer: baseTransfer,
      reason: "mint unreachable",
      existingTx: { id: "tx-r1", status: "pending", metadata: {} },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.update).toHaveBeenCalledWith(
      "tx-r1",
      expect.objectContaining({
        status: "failed",
        metadata: expect.objectContaining({ error: "mint unreachable" }),
      }),
    );
    expect(triggerTxRefresh).toHaveBeenCalledOnce();
  });

  it("transfer:failed on an already-settled TX → does NOT clobber it (stale failure)", async () => {
    const { triggerTxRefresh, mockTxRepo } = makeBridge({
      event: "transfer:failed",
      transfer: baseTransfer,
      reason: "stale rollback",
      existingTx: {
        id: "tx-r1",
        status: "settled",
        outcome: "reclaimed",
        metadata: {},
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.update).not.toHaveBeenCalled();
    expect(mockTxRepo.save).not.toHaveBeenCalled();
    expect(triggerTxRefresh).not.toHaveBeenCalled();
  });

  it("transfer:failed (no TX) → fires refresh after creating a new failed TX", async () => {
    const { triggerTxRefresh, mockTxRepo } = makeBridge({
      event: "transfer:failed",
      transfer: baseTransfer,
      reason: "mint unreachable",
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: "tx-r1", status: "failed" }),
    );
    expect(triggerTxRefresh).toHaveBeenCalledOnce();
  });

  // A reclaim spends the same proofs a claim does, so a late poll can raise
  // transfer:settled for money that came back to us. A settled ecash send is
  // terminal — relabelling it 'claimed' would tell the user their reclaim failed.
  it("transfer:settled must not flip an already-reclaimed ecash send to claimed", async () => {
    const { triggerTxRefresh, mockTxRepo } = makeBridge({
      event: "transfer:settled",
      transfer: { ...baseTransfer, phase: "settled" },
      existingTx: {
        id: "tx-r1",
        status: "settled",
        outcome: "reclaimed",
        protocol: "cashu-token",
        metadata: {},
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.update).not.toHaveBeenCalled();
    expect(triggerTxRefresh).not.toHaveBeenCalled();
  });

  it("transfer:settled must not re-stamp an already-claimed ecash send", async () => {
    const { mockTxRepo } = makeBridge({
      event: "transfer:settled",
      transfer: { ...baseTransfer, phase: "settled" },
      existingTx: {
        id: "tx-r1",
        status: "settled",
        outcome: "claimed",
        protocol: "cashu-token",
        completedAt: 1_000,
        metadata: {},
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.update).not.toHaveBeenCalled();
  });

  // The guard is scoped to ecash: a bolt11 send is created settled at submit
  // time, and its transfer:settled is the only carrier of preimage/effective fee.
  it("transfer:settled still writes preimage + effective fee onto a settled bolt11 send", async () => {
    const { mockTxRepo } = makeBridge({
      event: "transfer:settled",
      transfer: {
        ...baseTransfer,
        phase: "settled",
        transportRef: {
          type: "bolt11-melt",
          protocol: "bolt11",
          preimage: "preimage-abc",
          effectiveFee: 120,
        },
      },
      existingTx: {
        id: "tx-r1",
        status: "settled",
        outcome: "claimed",
        protocol: "bolt11",
        fee: { quoted: sat(150) },
        metadata: {},
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(mockTxRepo.update).toHaveBeenCalledWith(
      "tx-r1",
      expect.objectContaining({
        fee: { quoted: sat(150), effective: sat(120) },
        metadata: expect.objectContaining({ preimage: "preimage-abc" }),
      }),
    );
  });
});

describe("TransferTxBridge disposal", () => {
  it("drains an already dispatched save after disconnect and ignores later events", async () => {
    const { createEventBus } = await import("@/core/events/event-bus");
    const eventBus = createEventBus();
    let finishSave!: () => void;
    const save = vi.fn(() => new Promise<void>((resolve) => { finishSave = resolve; }));
    const txRepo = { getById: vi.fn().mockResolvedValue(null), save };
    const disconnect = connectTransferTxBridge({ eventBus, txRepo: txRepo as unknown as TransactionRepository });
    const event = {
      type: "transfer:settled" as const,
      payload: { transfer: {
        id: "receipt", txId: "tx-receipt", direction: "incoming" as const,
        phase: "settled" as const, finality: "immediate" as const, onExpiry: "expire" as const,
        amount: 10, createdAt: 1, updatedAt: 1,
        transportRef: { type: "lightning-address", protocol: "bolt11", mintUrl: "https://mint.example" },
      } },
    };
    eventBus.emit(event);
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    disconnect();
    let drained = false;
    const idle = disconnect.waitForIdle().then(() => { drained = true; });
    await Promise.resolve();
    expect(drained).toBe(false);
    eventBus.emit(event);
    expect(save).toHaveBeenCalledOnce();
    finishSave();
    await idle;
    expect(drained).toBe(true);
  });
});

describe("TransferTxBridge - onchain send (protocol from ref.type, not ref.protocol)", () => {
  const ADDRESS = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
  const TXID = "64c5b56cec8de37451449955c80805c23e6474bbcbb39fad957f6376e75e13fc";
  const baseRef = {
    type: "onchain-melt", quoteId: "q1", operationId: "op1", address: ADDRESS, mintUrl: "https://mint.test",
    feeId: 2, feeReserve: 14534, destination: ADDRESS, memo: "rent",
  };
  const settledRef = { ...baseRef, outpoint: `${TXID}:0`, txid: TXID, effectiveFee: 11000 };
  const makeTransfer = (phase: string, transportRef: Record<string, unknown> = baseRef) => ({
    id: "transfer-o1", txId: "tx-o1", direction: "outgoing", phase, finality: "deferred", onExpiry: "fail",
    amount: 30000, transportRef, createdAt: Date.now(), updatedAt: Date.now(),
  });
  const pendingOnchainTx = {
    id: "tx-o1", direction: "send", method: "onchain", protocol: "onchain", status: "pending",
    fee: { quoted: sat(14534) }, metadata: { address: ADDRESS, quoteId: "q1", feeId: 2, operationId: "op1" },
  };

  function run(event: string, transfer: Record<string, unknown>, existingTx: Record<string, unknown> | null = null) {
    const triggerTxRefresh = vi.fn();
    const txRepo = {
      getById: vi.fn().mockResolvedValue(existingTx),
      save: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
      list: vi.fn().mockResolvedValue([]),
    };
    const eventBus = {
      on: vi.fn((name, handler) => {
        if (name === event) handler({ payload: { transfer, reason: "boom" } });
        return () => {};
      }),
    };
    connectTransferTxBridge({
      eventBus: eventBus as unknown as EventBus,
      txRepo: txRepo as unknown as TransactionRepository,
      triggerTxRefresh,
    });
    return { txRepo, triggerTxRefresh };
  }
  const settle = () => new Promise((r) => setTimeout(r, 10));

  describe("transfer:submitted", () => {
    it("saves a pending onchain send (not an unclaimed ecash token)", async () => {
      const { txRepo, triggerTxRefresh } = run("transfer:submitted", makeTransfer("awaiting_confirmation"));
      await settle();
      expect(txRepo.save).toHaveBeenCalledOnce();
      const tx = txRepo.save.mock.calls[0][0];
      expect(tx).toMatchObject({
        id: "tx-o1", direction: "send", method: "onchain", protocol: "onchain", status: "pending",
        amount: sat(30000), accountId: "https://mint.test", fee: { quoted: sat(14534) }, memo: "rent",
        metadata: { address: ADDRESS, quoteId: "q1", feeId: 2, operationId: "op1", destination: ADDRESS, direction: "outgoing" },
      });
      expect(tx.outcome).not.toBe("unclaimed");
      expect(tx.metadata).not.toHaveProperty("feeSats");
      expect(tx.metadata).not.toHaveProperty("tokenState");
      expect(tx.metadata).not.toHaveProperty("token");
      expect(triggerTxRefresh).toHaveBeenCalled();
    });

    it("omits fee when the ref carries no reserve", async () => {
      const { feeReserve: _omit, ...ref } = baseRef;
      const { txRepo } = run("transfer:submitted", makeTransfer("awaiting_confirmation", ref));
      await settle();
      expect(txRepo.save.mock.calls[0][0].fee).toBeUndefined();
    });

    it("an already settled transfer is saved settled (immediate finalize path)", async () => {
      const { txRepo } = run("transfer:submitted", makeTransfer("settled", settledRef));
      await settle();
      expect(txRepo.save.mock.calls[0][0]).toMatchObject({ method: "onchain", protocol: "onchain", status: "settled" });
    });

    it("an existing tx is not saved again", async () => {
      const { txRepo } = run("transfer:submitted", makeTransfer("awaiting_confirmation"), pendingOnchainTx);
      await settle();
      expect(txRepo.save).not.toHaveBeenCalled();
    });
  });

  describe("transfer:settled", () => {
    it("settles the existing tx; fee keeps the quoted reserve and adds the effective fee; metadata gets txid/outpoint/feeSats", async () => {
      const { txRepo, triggerTxRefresh } = run("transfer:settled", makeTransfer("settled", settledRef), pendingOnchainTx);
      await settle();
      expect(txRepo.update).toHaveBeenCalledExactlyOnceWith("tx-o1", expect.objectContaining({
        status: "settled", method: "onchain", protocol: "onchain",
        fee: { quoted: sat(14534), effective: sat(11000) },
        metadata: expect.objectContaining({ address: ADDRESS, operationId: "op1", txid: TXID, outpoint: `${TXID}:0`, feeSats: 11000 }),
      }));
      expect(txRepo.update.mock.calls[0][1].metadata).not.toHaveProperty("tokenState");
      expect(triggerTxRefresh).toHaveBeenCalled();
    });

    it("without txid/fee in the ref: settles, no effective fee and no txid keys", async () => {
      const { txRepo } = run("transfer:settled", makeTransfer("settled"), pendingOnchainTx);
      await settle();
      const tx = txRepo.update.mock.calls[0][1];
      expect(tx.status).toBe("settled");
      expect(tx.fee).toEqual({ quoted: sat(14534) });
      for (const key of ["txid", "outpoint", "feeSats"]) expect(tx.metadata).not.toHaveProperty(key);
    });

    it("an onchain tx that is already settled is still updated with the settled ref (no ecash early return)", async () => {
      const { txRepo } = run("transfer:settled", makeTransfer("settled", settledRef), { ...pendingOnchainTx, status: "settled" });
      await settle();
      expect(txRepo.update).toHaveBeenCalledOnce();
      expect(txRepo.update.mock.calls[0][1].metadata).toMatchObject({ txid: TXID });
    });

    it("no existing tx: creates the onchain tx settled with the same fields", async () => {
      const { txRepo } = run("transfer:settled", makeTransfer("settled", settledRef));
      await settle();
      expect(txRepo.save).toHaveBeenCalledOnce();
      expect(txRepo.save.mock.calls[0][0]).toMatchObject({
        id: "tx-o1", direction: "send", method: "onchain", protocol: "onchain", status: "settled", amount: sat(30000),
        fee: { quoted: sat(14534), effective: sat(11000) },
        metadata: { address: ADDRESS, txid: TXID, outpoint: `${TXID}:0`, feeSats: 11000 },
      });
      expect(txRepo.save.mock.calls[0][0].outcome).not.toBe("unclaimed");
    });
  });

  describe("transfer:failed", () => {
    it("no existing tx: creates a failed onchain tx with address + operationId metadata", async () => {
      const { txRepo } = run("transfer:failed", makeTransfer("failed"));
      await settle();
      expect(txRepo.save).toHaveBeenCalledOnce();
      expect(txRepo.save.mock.calls[0][0]).toMatchObject({
        method: "onchain", protocol: "onchain", status: "failed", metadata: { address: ADDRESS, operationId: "op1" },
      });
    });

    it("existing tx: failed in place, nothing created", async () => {
      const { txRepo } = run("transfer:failed", makeTransfer("failed"), pendingOnchainTx);
      await settle();
      expect(txRepo.save).not.toHaveBeenCalled();
      expect(txRepo.update).toHaveBeenCalledExactlyOnceWith("tx-o1", expect.objectContaining({ status: "failed" }));
    });
  });

  it("transfer:reclaimed is ignored for onchain (no ecash relabel, no update, no refresh)", async () => {
    const { txRepo, triggerTxRefresh } = run("transfer:reclaimed", makeTransfer("settled"), pendingOnchainTx);
    await settle();
    expect(txRepo.update).not.toHaveBeenCalled();
    expect(txRepo.save).not.toHaveBeenCalled();
    expect(triggerTxRefresh).not.toHaveBeenCalled();
  });

  it("a pending onchain send is never a reclaimable send", async () => {
    const { txRepo } = run("transfer:submitted", makeTransfer("awaiting_confirmation"));
    await settle();
    expect(isReclaimableSend(txRepo.save.mock.calls[0][0])).toBe(false);
  });
});
