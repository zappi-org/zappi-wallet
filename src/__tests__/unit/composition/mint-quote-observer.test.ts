/**
 * MintQuoteObserver — safety net for the Lightning-receive recording contract.
 *
 * This module is the only path that creates a transaction record when the mint
 * finalizes an invoice payment (mint-op:finalized). Pinned contract:
 * - Phase 5 path: if an OperationMap mapping exists, settle the existing pending
 *   TX (never create a new TX)
 * - idempotent: an already-settled/recorded quote returns false with no side effects
 * - on successful record: increment txRefreshTrigger + broadcast 'balance_changed'
 *   to other tabs
 * - swap quotes are skipped (SwapService records swap transactions separately)
 * - a recording failure never escapes the event handler (no unhandled rejection)
 *
 * To isolate module-global injected state (injectDependencies), each test uses a
 * fresh module instance via vi.resetModules + dynamic import.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Amount } from '@cashu/coco-core'
import type { OperationMap } from '@/core/ports/driven/operation-map.port'
import type { TransactionRepository } from '@/core/ports/driven/transaction.repository.port'
import type { CashuRuntimeManager } from '@/modules/cashu/cashu-runtime'

const { legacyRepoMock, broadcastSyncMock } = vi.hoisted(() => ({
  legacyRepoMock: {
    findById: vi.fn(),
    save: vi.fn(),
  },
  broadcastSyncMock: vi.fn(),
}))

vi.mock('@/composition/legacy-transaction-repo', () => ({
  getTransactionRepo: () => legacyRepoMock,
}))
vi.mock('@/utils/cross-tab-sync', () => ({
  broadcastSync: broadcastSyncMock,
}))

async function load() {
  vi.resetModules()
  const observer = await import('@/composition/mint-quote-observer')
  const { useAppStore } = await import('@/store')
  const { markQuoteAsSwap, unmarkQuoteAsSwap } = await import('@/modules/cashu')
  return { observer, useAppStore, markQuoteAsSwap, unmarkQuoteAsSwap }
}

// resolvedTxId is required — prevents a default merge (??) from swallowing an intended null
function makeInjected(opts: {
  resolvedTxId: string | null
  existingTx?: Record<string, unknown> | null
}) {
  const opMap = {
    resolve: vi.fn().mockResolvedValue(opts.resolvedTxId),
    register: vi.fn(),
  } satisfies OperationMap
  const txRepo = {
    getById: vi.fn().mockResolvedValue(
      opts.existingTx === undefined
        ? { id: 'tx-mapped', status: 'pending', metadata: {} }
        : opts.existingTx,
    ),
    update: vi.fn().mockResolvedValue(undefined),
  }
  return { opMap, txRepo: txRepo as unknown as TransactionRepository, txRepoMock: txRepo }
}

const RECEIVE_PARAMS = {
  quoteId: 'quote-1',
  mintUrl: 'https://mint.example.com',
  amount: 21,
  bolt11: 'lnbc-req',
}

describe('recordLightningReceive', () => {
  beforeEach(() => {
    legacyRepoMock.findById.mockReset().mockResolvedValue(null)
    legacyRepoMock.save.mockReset().mockResolvedValue(undefined)
    broadcastSyncMock.mockReset()
  })

  it('Phase 5 path: settles the mapped pending TX and fires refresh + broadcast', async () => {
    const { observer, useAppStore } = await load()
    const { opMap, txRepo, txRepoMock } = makeInjected({ resolvedTxId: 'tx-mapped' })
    observer.injectDependencies(opMap, txRepo)

    const before = useAppStore.getState().txRefreshTrigger
    const recorded = await observer.recordLightningReceive(RECEIVE_PARAMS)

    expect(recorded).toBe(true)
    expect(txRepoMock.update).toHaveBeenCalledWith(
      'tx-mapped',
      expect.objectContaining({
        status: 'settled',
        outcome: 'claimed',
        completedAt: expect.any(Number),
      }),
    )
    // the settle path never creates a new TX (double record = balance shown twice)
    expect(legacyRepoMock.save).not.toHaveBeenCalled()
    expect(useAppStore.getState().txRefreshTrigger).toBe(before + 1)
    expect(broadcastSyncMock).toHaveBeenCalledWith('balance_changed')
  })

  it('Phase 5 path: backfills bolt11 only on a TX that had none', async () => {
    const { observer } = await load()
    const { opMap, txRepo, txRepoMock } = makeInjected({ resolvedTxId: 'tx-mapped' })
    observer.injectDependencies(opMap, txRepo)

    await observer.recordLightningReceive(RECEIVE_PARAMS)
    const updateArg = txRepoMock.update.mock.calls[0][1] as { metadata?: { bolt11?: string } }
    expect(updateArg.metadata?.bolt11).toBe('lnbc-req')
  })

  it('Phase 5 path: does not overwrite an existing metadata.bolt11', async () => {
    const { observer } = await load()
    const { opMap, txRepo, txRepoMock } = makeInjected({
      resolvedTxId: 'tx-mapped',
      existingTx: { id: 'tx-mapped', status: 'pending', metadata: { bolt11: 'lnbc-original' } },
    })
    observer.injectDependencies(opMap, txRepo)

    await observer.recordLightningReceive(RECEIVE_PARAMS)
    const updateArg = txRepoMock.update.mock.calls[0][1] as { metadata?: unknown }
    expect(updateArg.metadata).toBeUndefined()
  })

  it('already-settled TX returns false — no re-record or re-fire (idempotent)', async () => {
    const { observer, useAppStore } = await load()
    const { opMap, txRepo, txRepoMock } = makeInjected({
      resolvedTxId: 'tx-mapped',
      existingTx: { id: 'tx-mapped', status: 'settled', metadata: {} },
    })
    observer.injectDependencies(opMap, txRepo)

    const before = useAppStore.getState().txRefreshTrigger
    const recorded = await observer.recordLightningReceive(RECEIVE_PARAMS)

    expect(recorded).toBe(false)
    expect(txRepoMock.update).not.toHaveBeenCalled()
    expect(useAppStore.getState().txRefreshTrigger).toBe(before)
    expect(broadcastSyncMock).not.toHaveBeenCalled()
  })

  it('no mapping → fallback: creates a new TX as tx-{quoteId} in the legacy repo', async () => {
    const { observer, useAppStore } = await load()
    const { opMap, txRepo } = makeInjected({ resolvedTxId: null })
    observer.injectDependencies(opMap, txRepo)

    const before = useAppStore.getState().txRefreshTrigger
    const recorded = await observer.recordLightningReceive(RECEIVE_PARAMS)

    expect(recorded).toBe(true)
    expect(legacyRepoMock.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'tx-quote-1',
        direction: 'receive',
        type: 'lightning',
        amount: 21,
        mintUrl: 'https://mint.example.com',
        status: 'completed',
        metadata: { quoteId: 'quote-1' },
      }),
    )
    expect(useAppStore.getState().txRefreshTrigger).toBe(before + 1)
    expect(broadcastSyncMock).toHaveBeenCalledWith('balance_changed')
  })

  it('with no injection at all (transitional) goes straight to the fallback path', async () => {
    const { observer } = await load()
    const recorded = await observer.recordLightningReceive(RECEIVE_PARAMS)
    expect(recorded).toBe(true)
    expect(legacyRepoMock.save).toHaveBeenCalled()
  })

  it('fallback is idempotent too: returns false with no side effects when tx-{quoteId} exists', async () => {
    const { observer } = await load()
    legacyRepoMock.findById.mockResolvedValue({ id: 'tx-quote-1' })

    const recorded = await observer.recordLightningReceive(RECEIVE_PARAMS)

    expect(recorded).toBe(false)
    expect(legacyRepoMock.save).not.toHaveBeenCalled()
    expect(broadcastSyncMock).not.toHaveBeenCalled()
  })
})

describe('connectMintQuoteObserver', () => {
  beforeEach(() => {
    legacyRepoMock.findById.mockReset().mockResolvedValue(null)
    legacyRepoMock.save.mockReset().mockResolvedValue(undefined)
    broadcastSyncMock.mockReset()
  })

  type FinalizedHandler = (event: {
    operation: { state: string; quoteId: string; amount: Amount; request?: string }
    mintUrl: string
  }) => Promise<void>

  function makeManager() {
    const handlers: Record<string, FinalizedHandler> = {}
    const unsub = vi.fn()
    const manager = {
      on: vi.fn((event: string, handler: FinalizedHandler) => {
        handlers[event] = handler
        return unsub
      }),
    }
    return { manager: manager as unknown as CashuRuntimeManager, handlers, unsub }
  }

  it('finalized event → records the transaction (fallback path)', async () => {
    const { observer } = await load()
    const { manager, handlers } = makeManager()
    observer.connectMintQuoteObserver(manager)

    await handlers['mint-op:finalized']({
      operation: { state: 'finalized', quoteId: 'quote-live', amount: Amount.from(5), request: 'lnbc-x' },
      mintUrl: 'https://mint.example.com',
    })

    expect(legacyRepoMock.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'tx-quote-live', amount: 5 }),
    )
  })

  it('does not record a swap quote (SwapService records it separately — prevents double recording)', async () => {
    const { observer, markQuoteAsSwap, unmarkQuoteAsSwap } = await load()
    const { manager, handlers } = makeManager()
    observer.connectMintQuoteObserver(manager)

    markQuoteAsSwap('quote-swap')
    try {
      await handlers['mint-op:finalized']({
        operation: { state: 'finalized', quoteId: 'quote-swap', amount: Amount.from(5) },
        mintUrl: 'https://mint.example.com',
      })
      expect(legacyRepoMock.save).not.toHaveBeenCalled()
    } finally {
      unmarkQuoteAsSwap('quote-swap')
    }
  })

  it('rejects an amount above Number.MAX_SAFE_INTEGER instead of recording it', async () => {
    const { observer } = await load()
    const { manager, handlers } = makeManager()
    observer.connectMintQuoteObserver(manager)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await handlers['mint-op:finalized']({
        operation: { state: 'finalized', quoteId: 'quote-huge', amount: Amount.from(2n ** 60n) },
        mintUrl: 'https://mint.example.com',
      })
      expect(legacyRepoMock.save).not.toHaveBeenCalled()
      expect(errorSpy).toHaveBeenCalledWith(
        '[MintQuoteObserver] Failed to record transaction:',
        expect.objectContaining({ message: expect.stringMatching(/MAX_SAFE_INTEGER|safe integer/) }),
      )
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('ignores non-finalized states', async () => {
    const { observer } = await load()
    const { manager, handlers } = makeManager()
    observer.connectMintQuoteObserver(manager)

    await handlers['mint-op:finalized']({
      operation: { state: 'pending', quoteId: 'quote-p', amount: Amount.from(5) },
      mintUrl: 'https://mint.example.com',
    })

    expect(legacyRepoMock.save).not.toHaveBeenCalled()
  })

  it('a recording failure is swallowed inside the handler (no unhandled rejection)', async () => {
    const { observer } = await load()
    const { manager, handlers } = makeManager()
    observer.connectMintQuoteObserver(manager)

    legacyRepoMock.save.mockRejectedValue(new Error('db down'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await expect(
        handlers['mint-op:finalized']({
          operation: { state: 'finalized', quoteId: 'quote-err', amount: Amount.from(5) },
          mintUrl: 'https://mint.example.com',
        }),
      ).resolves.toBeUndefined()
      expect(errorSpy).toHaveBeenCalledWith(
        '[MintQuoteObserver] Failed to record transaction:',
        expect.any(Error),
      )
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('disconnect releases the subscription; re-calling connect releases the old one and re-subscribes', async () => {
    const { observer } = await load()
    const { manager, unsub } = makeManager()

    observer.connectMintQuoteObserver(manager)
    observer.connectMintQuoteObserver(manager) // reconnect — releases the previous subscription
    expect(unsub).toHaveBeenCalledTimes(1)

    observer.disconnectMintQuoteObserver()
    expect(unsub).toHaveBeenCalledTimes(2)
  })
})

describe('recordOfferPayment (reusable BOLT12 offer)', () => {
  beforeEach(() => {
    legacyRepoMock.save.mockReset()
    broadcastSyncMock.mockReset()
  })

  function makeRepo() {
    const rows = new Map<string, Record<string, unknown>>()
    const txRepo = {
      getById: vi.fn(async (id: string) => rows.get(id) ?? null),
      save: vi.fn(async (tx: { id: string }) => { rows.set(tx.id, tx as never) }),
      update: vi.fn(),
    }
    return { txRepo: txRepo as unknown as TransactionRepository, txRepoMock: txRepo, rows }
  }

  it('records every payment of the same offer as its own settled tx', async () => {
    const { observer } = await load()
    const { txRepo, txRepoMock } = makeRepo()
    observer.injectDependencies({ resolve: vi.fn(), register: vi.fn() } as never, txRepo)

    const base = { quoteId: 'offer-q', mintUrl: 'https://mint.example.com', offer: 'lno1x' }
    expect(await observer.recordOfferPayment({ ...base, operationId: 'op-1', amount: 21 })).toBe(true)
    expect(await observer.recordOfferPayment({ ...base, operationId: 'op-2', amount: 1000 })).toBe(true)

    expect(txRepoMock.save).toHaveBeenCalledTimes(2)
    const first = txRepoMock.save.mock.calls[0][0] as unknown as Record<string, unknown> & { metadata: Record<string, unknown> }
    expect(first).toMatchObject({ id: 'tx-op-1', direction: 'receive', protocol: 'bolt12', status: 'settled' })
    expect(first.metadata).toMatchObject({ offerRef: 'offer-q', bolt12: 'lno1x' })
  })

  it('is idempotent per operation', async () => {
    const { observer } = await load()
    const { txRepo, txRepoMock } = makeRepo()
    observer.injectDependencies({ resolve: vi.fn(), register: vi.fn() } as never, txRepo)
    const p = { operationId: 'op-1', quoteId: 'q', mintUrl: 'm', amount: 5 }
    expect(await observer.recordOfferPayment(p)).toBe(true)
    expect(await observer.recordOfferPayment(p)).toBe(false)
    expect(txRepoMock.save).toHaveBeenCalledTimes(1)
  })

  it('connected observer records a bolt12 finalize as an offer payment, one tx per operation', async () => {
    const { observer } = await load()
    const { txRepo, txRepoMock } = makeRepo()
    observer.injectDependencies({ resolve: vi.fn(), register: vi.fn() } as never, txRepo)
    const handlers: Record<string, (e: unknown) => Promise<void>> = {}
    const manager = {
      on: vi.fn((name: string, h: (e: unknown) => Promise<void>) => { handlers[name] = h; return vi.fn() }),
    } as unknown as CashuRuntimeManager
    observer.connectMintQuoteObserver(manager)

    for (const id of ['op-1', 'op-2']) {
      await handlers['mint-op:finalized']({
        operation: { state: 'finalized', method: 'bolt12', id, quoteId: 'offer-q', amount: Amount.from(7), request: 'lno1x' },
        mintUrl: 'https://mint.example.com',
      })
    }
    expect(txRepoMock.save).toHaveBeenCalledTimes(2)
    expect(legacyRepoMock.save).not.toHaveBeenCalled()
  })
})
