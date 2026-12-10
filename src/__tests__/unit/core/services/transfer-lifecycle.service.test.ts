/**
 * TransferLifecycleService — unit tests
 *
 * Verifies the full state machine with a mock Store, mock Operator, and spy EventBus.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { PendingTransfer, TransferPhase } from '@/core/domain/pending-transfer'
import { createPendingTransfer, transitionPhase } from '@/core/domain/pending-transfer'
import { amount } from '@/core/domain/amount'
import { createEventBus, type EventBus } from '@/core/events/event-bus'
import { InMemoryPendingTransferStore } from '../../../helpers/transfer-lifecycle.mock-store'
import { TransferLifecycleService } from '@/core/services/transfer-lifecycle.service'
import type { TransferIntent, TransferOperator } from '@/core/ports/driven/transfer-operator.port'

describe('TransferLifecycleService', () => {
  let store: InMemoryPendingTransferStore
  let eventBus: EventBus
  let service: TransferLifecycleService
  let emittedEvents: Array<{ type: string; payload: unknown }>

  beforeEach(() => {
    store = new InMemoryPendingTransferStore()
    eventBus = createEventBus()
    emittedEvents = []

    // Intercept and record every emitted event
    const originalEmit = eventBus.emit.bind(eventBus)
    eventBus.emit = (event) => {
      emittedEvents.push({ type: event.type, payload: (event as { payload: unknown }).payload })
      originalEmit(event)
    }
  })

  function createService(operators: Map<string, TransferOperator>) {
    service = new TransferLifecycleService(store, operators, eventBus)
  }

  function makeMockOperator(overrides?: Partial<TransferOperator>): TransferOperator {
    return {
      protocol: 'mock',
      prepare: vi.fn().mockResolvedValue(
        createPendingTransfer({
          id: 'transfer-1',
          txId: 'tx-1',
          direction: 'outgoing',
          finality: 'immediate',
          onExpiry: 'fail',
          transportRef: { protocol: 'mock' },
          now: Date.now(),
        }),
      ),
      execute: vi.fn().mockImplementation((transfer: PendingTransfer) =>
        Promise.resolve(transitionPhase(transfer, 'submitted', Date.now())),
      ),
      poll: vi.fn().mockResolvedValue('settled' as TransferPhase),
      reclaim: vi.fn().mockResolvedValue(undefined),
      processIncoming: vi.fn().mockImplementation((transfer: PendingTransfer) =>
        Promise.resolve(transitionPhase(transfer, 'awaiting_confirmation', Date.now())),
      ),
      prepareReceive: vi.fn().mockResolvedValue(
        createPendingTransfer({
          id: 'incoming-1',
          txId: 'tx-in-1',
          direction: 'incoming',
          finality: 'deferred',
          onExpiry: 'expire',
          transportRef: { protocol: 'mock', request: 'lnbc1...' },
          now: Date.now(),
        }),
      ),
      claimReceive: vi.fn().mockImplementation((transfer: PendingTransfer) =>
        Promise.resolve(transitionPhase(transfer, 'settled', Date.now())),
      ),
      ...overrides,
    }
  }

  // ─── initiateTransfer ───

  describe('initiateTransfer', () => {
    it('runs prepare → store.create → execute → store.update in order', async () => {
      const mockOp = makeMockOperator()
      createService(new Map([['mock', mockOp]]))

      const intent: TransferIntent = {
        txId: 'tx-1',
        accountId: 'mint-1',
        amount: amount(1000, 'sat'),
      }

      const result = await service.initiateTransfer(intent, 'mock')

      expect(mockOp.prepare).toHaveBeenCalledWith(intent)
      expect(mockOp.execute).toHaveBeenCalled()
      expect(store.size()).toBe(1)
      expect(result.phase).toBe('submitted')

      const submittedEvent = emittedEvents.find((e) => e.type === 'transfer:submitted')
      expect(submittedEvent).toBeDefined()
    })

    it('passes the intent, including operator-specific options, to the operator unchanged', async () => {
      const mockOp = makeMockOperator()
      createService(new Map([['mock', mockOp]]))
      const intent: TransferIntent = {
        txId: 'tx-1', accountId: 'mint-1', amount: amount(1000, 'sat'), options: { quoteId: 'q1', feeId: 2 },
      }

      await service.initiateTransfer(intent, 'mock')

      expect(vi.mocked(mockOp.prepare).mock.calls[0][0]).toBe(intent)
      expect(vi.mocked(mockOp.prepare).mock.calls[0][0].options).toStrictEqual({ quoteId: 'q1', feeId: 2 })
    })

    it('transitions to failed when execute fails', async () => {
      const mockOp = makeMockOperator({
        execute: vi.fn().mockRejectedValue(new Error('network error')),
      })
      createService(new Map([['mock', mockOp]]))

      const result = await service.initiateTransfer(
        { txId: 'tx-1', accountId: 'mint-1', amount: amount(1000, 'sat') },
        'mock',
      )

      expect(result.phase).toBe('failed')
      const failedEvent = emittedEvents.find((e) => e.type === 'transfer:failed')
      expect(failedEvent).toBeDefined()
    })

    it('errors on an unknown protocol', async () => {
      createService(new Map())

      await expect(
        service.initiateTransfer(
          { txId: 'tx-1', accountId: 'mint-1', amount: amount(1000, 'sat') },
          'unknown',
        ),
      ).rejects.toThrow('Unknown protocol')
    })
  })

  // ─── pollPendingTransfers ───

  describe('pollPendingTransfers', () => {
    it('updates store and emits event on phase change', async () => {
      const mockOp = makeMockOperator({
        poll: vi.fn().mockResolvedValue('settled'),
      })
      createService(new Map([['mock', mockOp]]))

      const transfer = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'outgoing',
        finality: 'immediate',
        onExpiry: 'fail',
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'in_transit', Date.now()))

      await service.pollPendingTransfers()

      const updated = await store.get('t1')
      expect(updated?.phase).toBe('settled')

      const phaseEvent = emittedEvents.find((e) => e.type === 'transfer:phase-changed')
      expect(phaseEvent).toBeDefined()
      expect(phaseEvent?.payload).toMatchObject({ previousPhase: 'in_transit' })
    })

    it('calls finalizeTransfer on settled/failed (cleanup event)', async () => {
      const mockOp = makeMockOperator({
        poll: vi.fn().mockResolvedValue('settled'),
      })
      createService(new Map([['mock', mockOp]]))

      const transfer = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'outgoing',
        finality: 'immediate',
        onExpiry: 'fail',
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'in_transit', Date.now()))

      await service.pollPendingTransfers()

      const settledEvent = emittedEvents.find((e) => e.type === 'transfer:settled')
      expect(settledEvent).toBeDefined()
    })

    it('skips when operator is not found', async () => {
      createService(new Map())

      const transfer = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'outgoing',
        finality: 'immediate',
        onExpiry: 'fail',
        transportRef: { protocol: 'unknown' },
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'in_transit', Date.now()))

      await service.pollPendingTransfers()

      const unchanged = await store.get('t1')
      expect(unchanged?.phase).toBe('in_transit')
    })
  })

  // ─── settledRef write-back (operator-owned protocol data persisted on settle) ───

  describe('settledRef', () => {
    const OLD_REF = { protocol: 'mock', operationId: 'op-1', quoteId: 'q-1' }
    const NEW_REF = { ...OLD_REF, outpoint: 'abc:0', txid: 'abc', effectiveFee: 11 }

    const seedOutgoing = async (direction: 'outgoing' | 'incoming' = 'outgoing') => {
      const base = createPendingTransfer({
        id: 't1', txId: 'tx-1', direction, finality: 'deferred', onExpiry: 'fail', transportRef: OLD_REF, now: Date.now(),
      })
      await store.create(transitionPhase(base, 'awaiting_confirmation', Date.now()))
    }
    const settledEventRef = () => {
      const event = emittedEvents.find((e) => e.type === 'transfer:settled')
      return (event?.payload as { transfer: PendingTransfer } | undefined)?.transfer.transportRef
    }
    const operator = (settledRef: TransferOperator['settledRef']) =>
      makeMockOperator({ poll: vi.fn().mockResolvedValue('settled'), settledRef })

    // every path that ends an outgoing transfer in 'settled'
    const PATHS: [string, () => Promise<unknown>][] = [
      ['poll', () => service.pollPendingTransfers()],
      ['resolveTransfer', () => service.resolveTransfer('t1', 'settled')],
      ['resolveByOperationRef', () => service.resolveByOperationRef('op-1', 'settled')],
    ]

    it.each(PATHS)('%s: persists the settledRef before transfer:settled, and the event carries it', async (_name, run) => {
      const settledRef = vi.fn().mockResolvedValue(NEW_REF)
      createService(new Map([['mock', operator(settledRef)]]))
      await seedOutgoing()
      let storedWhenEmitted: unknown
      const emit = eventBus.emit
      eventBus.emit = (event) => {
        if (event.type === 'transfer:settled') void store.get('t1').then((t) => { storedWhenEmitted = t?.transportRef })
        emit(event)
      }

      await run()
      await Promise.resolve()

      expect(settledRef).toHaveBeenCalledOnce()
      expect(settledRef.mock.calls[0][0]).toMatchObject({ id: 't1' })
      expect((await store.get('t1'))?.transportRef).toEqual(NEW_REF)
      expect(settledEventRef()).toEqual(NEW_REF)
      expect(storedWhenEmitted).toEqual(NEW_REF)
    })

    it.each(PATHS)('%s: a failing settledRef keeps the old ref (warned) and still settles', async (_name, run) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      createService(new Map([['mock', operator(vi.fn().mockRejectedValue(new Error('read failed')))]]))
      await seedOutgoing()

      await run()

      expect((await store.get('t1'))?.phase).toBe('settled')
      expect((await store.get('t1'))?.transportRef).toEqual(OLD_REF)
      expect(settledEventRef()).toEqual(OLD_REF)
      expect(warn).toHaveBeenCalled()
      warn.mockRestore()
    })

    it.each(PATHS)('%s: an operator without settledRef is unchanged', async (_name, run) => {
      createService(new Map([['mock', operator(undefined)]]))
      await seedOutgoing()
      await run()
      expect((await store.get('t1'))?.phase).toBe('settled')
      expect((await store.get('t1'))?.transportRef).toEqual(OLD_REF)
    })

    it('is not asked for failed transfers', async () => {
      const settledRef = vi.fn().mockResolvedValue(NEW_REF)
      createService(new Map([['mock', makeMockOperator({ poll: vi.fn().mockResolvedValue('failed'), settledRef })]]))
      await seedOutgoing()
      await service.pollPendingTransfers()
      expect(settledRef).not.toHaveBeenCalled()
    })

    it('stuck sweep (pollLocal -> settled) also writes the ref back', async () => {
      const settledRef = vi.fn().mockResolvedValue(NEW_REF)
      createService(new Map([['mock', makeMockOperator({ pollLocal: vi.fn().mockResolvedValue('settled'), settledRef })]]))
      await seedOutgoing()
      await service.runStuckSweepOnce()
      expect((await store.get('t1'))?.transportRef).toEqual(NEW_REF)
      expect(settledEventRef()).toEqual(NEW_REF)
    })
  })

  // ─── reclaimTransfer ───

  describe('reclaimTransfer', () => {
    it('calls rollback for recoverable + onExpiry: reclaim', async () => {
      const mockOp = makeMockOperator()
      createService(new Map([['mock', mockOp]]))

      const transfer = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'outgoing',
        finality: 'deferred',
        onExpiry: 'reclaim',
        expiresAt: Date.now() - 1000,
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'recoverable', Date.now()))

      await service.reclaimTransfer('t1')

      expect(mockOp.reclaim).toHaveBeenCalled()
      const updated = await store.get('t1')
      expect(updated?.phase).toBe('settled')

      const reclaimedEvent = emittedEvents.find((e) => e.type === 'transfer:reclaimed')
      expect(reclaimedEvent).toBeDefined()
    })

    it('errors with Cannot reclaim when settled', async () => {
      createService(new Map())

      const transfer = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'outgoing',
        finality: 'immediate',
        onExpiry: 'fail',
        transportRef: {},
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'settled', Date.now()))

      await expect(service.reclaimTransfer('t1')).rejects.toThrow('Cannot reclaim')
    })

    it('errors when the operator has no reclaim', async () => {
      const mockOp = makeMockOperator({ reclaim: undefined })
      createService(new Map([['mock', mockOp]]))

      const transfer = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'outgoing',
        finality: 'deferred',
        onExpiry: 'reclaim',
        expiresAt: Date.now() - 1000,
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'recoverable', Date.now()))

      await expect(service.reclaimTransfer('t1')).rejects.toThrow('Reclaim not supported')
    })
  })

  // ─── resolveReclaimByOperationRef ───

  describe('resolveReclaimByOperationRef', () => {
    it('resolves an active submitted send as reclaimed (emit + store update, true)', async () => {
      createService(new Map())

      const transfer = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'outgoing',
        finality: 'deferred',
        onExpiry: 'reclaim',
        transportRef: { protocol: 'mock', operationId: 'op-x' },
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'submitted', Date.now()))

      const result = await service.resolveReclaimByOperationRef('op-x')

      expect(result).toBe(true)
      expect((await store.get('t1'))?.phase).toBe('settled')

      const reclaimedEvent = emittedEvents.find((e) => e.type === 'transfer:reclaimed')
      expect(reclaimedEvent).toBeDefined()
      // Never a settled/failed event — that would mislabel the tx or fire the wrong toast
      expect(emittedEvents.some((e) => e.type === 'transfer:settled')).toBe(false)
      expect(emittedEvents.some((e) => e.type === 'transfer:failed')).toBe(false)
    })

    it('returns false with no emit when no active transfer matches', async () => {
      createService(new Map())

      const result = await service.resolveReclaimByOperationRef('missing-op')

      expect(result).toBe(false)
      expect(emittedEvents.some((e) => e.type === 'transfer:reclaimed')).toBe(false)
    })

    it('leaves a matching-ref transfer still in preparing alone (an execute-failure rollback is not a reclaim)', async () => {
      createService(new Map())

      // A send whose execute threw rolls the proofs back under the SAME
      // operationId but never leaves 'preparing', so it stays outside
      // listActive — the invariant that keeps a genuine failure from being
      // relabelled (and refunded in the UI) as a user reclaim.
      const transfer = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'outgoing',
        finality: 'deferred',
        onExpiry: 'reclaim',
        transportRef: { protocol: 'mock', operationId: 'op-x' },
        now: Date.now(),
      })
      await store.create(transfer)
      expect(transfer.phase).toBe('preparing')

      const result = await service.resolveReclaimByOperationRef('op-x')

      expect(result).toBe(false)
      expect((await store.get('t1'))?.phase).toBe('preparing')
      expect(emittedEvents).toEqual([])
    })
  })

  // ─── processIncomingTransfer ───

  describe('processIncomingTransfer', () => {
    it('delegates an incoming transfer to operator.processIncoming', async () => {
      const mockOp = makeMockOperator()
      createService(new Map([['mock', mockOp]]))

      const transfer = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'incoming',
        finality: 'deferred',
        onExpiry: 'expire',
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'submitted', Date.now()))

      await service.processIncomingTransfer('t1')

      expect(mockOp.processIncoming).toHaveBeenCalled()
      const updated = await store.get('t1')
      expect(updated?.phase).toBe('awaiting_confirmation')
    })

    it('skips when direction is not incoming', async () => {
      const mockOp = makeMockOperator()
      createService(new Map([['mock', mockOp]]))

      const transfer = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'outgoing',
        finality: 'immediate',
        onExpiry: 'fail',
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'submitted', Date.now()))

      await service.processIncomingTransfer('t1')

      expect(mockOp.processIncoming).not.toHaveBeenCalled()
    })
  })

  // ─── initiateIncomingTransfer ───

  describe('initiateIncomingTransfer', () => {
    it('prepareReceive → store.create → transfer:submitted', async () => {
      const mockOp = makeMockOperator()
      createService(new Map([['mock', mockOp]]))

      const intent: TransferIntent = {
        txId: 'tx-in-1',
        accountId: 'mint-1',
        amount: amount(1000, 'sat'),
      }

      const result = await service.initiateIncomingTransfer(intent, 'mock')

      expect(mockOp.prepareReceive).toHaveBeenCalledWith(intent)
      expect(store.size()).toBe(1)
      expect(result.direction).toBe('incoming')
      expect(result.phase).toBe('submitted')

      const submittedEvent = emittedEvents.find((e) => e.type === 'transfer:submitted')
      expect(submittedEvent).toBeDefined()
    })

    it('errors on a protocol without prepareReceive support', async () => {
      const mockOp = makeMockOperator({ prepareReceive: undefined })
      createService(new Map([['mock', mockOp]]))

      await expect(
        service.initiateIncomingTransfer(
          { txId: 'tx-in-1', accountId: 'mint-1', amount: amount(1000, 'sat') },
          'mock',
        ),
      ).rejects.toThrow('does not support incoming')
    })
  })

  // ─── claimIncomingTransfer ───

  describe('claimIncomingTransfer', () => {
    it('awaiting_confirmation → claimReceive → settled', async () => {
      const mockOp = makeMockOperator()
      createService(new Map([['mock', mockOp]]))

      const transfer = createPendingTransfer({
        id: 't-in-1',
        txId: 'tx-in-1',
        direction: 'incoming',
        finality: 'deferred',
        onExpiry: 'expire',
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'awaiting_confirmation', Date.now()))

      await service.claimIncomingTransfer('t-in-1')

      expect(mockOp.claimReceive).toHaveBeenCalled()
      const updated = await store.get('t-in-1')
      expect(updated?.phase).toBe('settled')

      const settledEvent = emittedEvents.find((e) => e.type === 'transfer:settled')
      expect(settledEvent).toBeDefined()
    })

    it('errors when not awaiting_confirmation', async () => {
      const mockOp = makeMockOperator()
      createService(new Map([['mock', mockOp]]))

      const transfer = createPendingTransfer({
        id: 't-in-1',
        txId: 'tx-in-1',
        direction: 'incoming',
        finality: 'deferred',
        onExpiry: 'expire',
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'submitted', Date.now()))

      await expect(service.claimIncomingTransfer('t-in-1')).rejects.toThrow(
        'not ready to be completed',
      )
    })

    it('errors when claimReceive is unsupported', async () => {
      const mockOp = makeMockOperator({ claimReceive: undefined })
      createService(new Map([['mock', mockOp]]))

      const transfer = createPendingTransfer({
        id: 't-in-1',
        txId: 'tx-in-1',
        direction: 'incoming',
        finality: 'deferred',
        onExpiry: 'expire',
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      await store.create(transitionPhase(transfer, 'awaiting_confirmation', Date.now()))

      await expect(service.claimIncomingTransfer('t-in-1')).rejects.toThrow(
        'Cannot claim this transfer',
      )
    })
  })

  // ─── recoverTransfers ───

  describe('recoverTransfers', () => {
    it('emits a needs-polling event for each active transfer', async () => {
      createService(new Map())

      const t1 = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'outgoing',
        finality: 'immediate',
        onExpiry: 'fail',
        transportRef: {},
        now: Date.now(),
      })
      await store.create(transitionPhase(t1, 'in_transit', Date.now()))

      const t2 = createPendingTransfer({
        id: 't2',
        txId: 'tx-2',
        direction: 'outgoing',
        finality: 'deferred',
        onExpiry: 'reclaim',
        transportRef: {},
        now: Date.now(),
      })
      await store.create(transitionPhase(t2, 'awaiting_confirmation', Date.now()))

      await service.recoverTransfers()

      const needsPolling = emittedEvents.filter((e) => e.type === 'transfer:needs-polling')
      expect(needsPolling).toHaveLength(2)
    })

    it('preparing incoming transitions to submitted then needs-polling', async () => {
      createService(new Map())

      const t1 = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'incoming',
        finality: 'deferred',
        onExpiry: 'expire',
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      await store.create(t1) // phase: preparing

      await service.recoverTransfers()

      const updated = await store.get('t1')
      expect(updated?.phase).toBe('submitted')

      const phaseChanged = emittedEvents.find((e) => e.type === 'transfer:phase-changed')
      expect(phaseChanged).toBeDefined()

      // Now submitted, so needs-polling is also emitted
      const needsPolling = emittedEvents.filter((e) => e.type === 'transfer:needs-polling')
      expect(needsPolling).toHaveLength(1)
    })

    describe('operator recoverPreparing (crash between execute and the phase write)', () => {
      const OLD_REF = { protocol: 'mock', operationId: 'op-1' }
      const NEW_REF = { ...OLD_REF, txid: 'abc', effectiveFee: 11 }
      const seedPreparing = (direction: 'outgoing' | 'incoming' = 'outgoing') =>
        store.create(createPendingTransfer({
          id: 't1', txId: 'tx-1', direction, finality: 'deferred', onExpiry: 'fail', transportRef: OLD_REF, now: Date.now(),
        }))
      const eventTypes = () => emittedEvents.map((e) => e.type)

      it.each<[string, TransferPhase, string]>([
        ['settled', 'settled', 'transfer:settled'],
        ['failed', 'failed', 'transfer:failed'],
        ['awaiting_confirmation', 'awaiting_confirmation', 'transfer:phase-changed'],
      ])('operator says %s: applied through the normal transition path (event %s)', async (_name, phase, event) => {
        const recoverPreparing = vi.fn().mockResolvedValue(phase)
        createService(new Map([['mock', makeMockOperator({ recoverPreparing })]]))
        await seedPreparing()

        await service.recoverTransfers()

        expect(recoverPreparing).toHaveBeenCalledOnce()
        expect(recoverPreparing.mock.calls[0][0]).toMatchObject({ id: 't1', phase: 'preparing' })
        expect((await store.get('t1'))?.phase).toBe(phase)
        expect(eventTypes()).toContain(event)
        const failed = emittedEvents.find((e) => e.type === 'transfer:failed')
        if (phase !== 'failed') expect(failed).toBeUndefined()
        else expect(JSON.stringify(failed?.payload)).not.toContain('app-crashed-during-execution')
      })

      it('settled: settledRef is persisted before transfer:settled and the event carries it', async () => {
        const settledRef = vi.fn().mockResolvedValue(NEW_REF)
        createService(new Map([['mock', makeMockOperator({ recoverPreparing: vi.fn().mockResolvedValue('settled'), settledRef })]]))
        await seedPreparing()

        await service.recoverTransfers()

        expect(settledRef).toHaveBeenCalledOnce()
        expect((await store.get('t1'))?.transportRef).toEqual(NEW_REF)
        const settled = emittedEvents.find((e) => e.type === 'transfer:settled')
        expect((settled?.payload as { transfer: PendingTransfer }).transfer.transportRef).toEqual(NEW_REF)
      })

      it.each<[string, TransferOperator['recoverPreparing']]>([
        ['null', vi.fn().mockResolvedValue(null)],
        ['a throw', vi.fn().mockRejectedValue(new Error('db closed'))],
      ])('%s keeps today\'s default: failed with app-crashed-during-execution', async (_name, recoverPreparing) => {
        createService(new Map([['mock', makeMockOperator({ recoverPreparing })]]))
        await seedPreparing()

        await service.recoverTransfers()

        expect((await store.get('t1'))?.phase).toBe('failed')
        const failed = emittedEvents.find((e) => e.type === 'transfer:failed')
        expect(JSON.stringify(failed?.payload)).toContain('app-crashed-during-execution')
      })

      it('an operator without the hook is unchanged (failed, default reason)', async () => {
        createService(new Map([['mock', makeMockOperator()]]))
        await seedPreparing()
        await service.recoverTransfers()
        expect((await store.get('t1'))?.phase).toBe('failed')
      })

      it('is not consulted for incoming transfers (they go to submitted)', async () => {
        const recoverPreparing = vi.fn().mockResolvedValue('settled')
        createService(new Map([['mock', makeMockOperator({ recoverPreparing })]]))
        await seedPreparing('incoming')
        await service.recoverTransfers()
        expect(recoverPreparing).not.toHaveBeenCalled()
        expect((await store.get('t1'))?.phase).toBe('submitted')
      })
    })

    it('preparing outgoing transitions to failed', async () => {
      createService(new Map())

      const t1 = createPendingTransfer({
        id: 't1',
        txId: 'tx-1',
        direction: 'outgoing',
        finality: 'immediate',
        onExpiry: 'fail',
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      await store.create(t1) // phase: preparing

      await service.recoverTransfers()

      const updated = await store.get('t1')
      expect(updated?.phase).toBe('failed')

      const failedEvent = emittedEvents.find((e) => e.type === 'transfer:failed')
      expect(failedEvent).toBeDefined()

      // preparing isn't active, so no needs-polling
      const needsPolling = emittedEvents.filter((e) => e.type === 'transfer:needs-polling')
      expect(needsPolling).toHaveLength(0)
    })

    it('skips a preparing transfer whose initiateTransfer is live in this process', async () => {
      let resolveExecute: () => void = () => {}
      const mockOp = makeMockOperator({
        execute: vi.fn().mockImplementation(
          (transfer: PendingTransfer) =>
            new Promise<PendingTransfer>((resolve) => {
              resolveExecute = () => resolve(transitionPhase(transfer, 'submitted', Date.now()))
            }),
        ),
      })
      createService(new Map([['mock', mockOp]]))

      const pending = service.initiateTransfer(
        { txId: 'tx-1', accountId: 'mint-1', amount: amount(1000, 'sat') },
        'mock',
      )
      // Let prepare + store.create land while execute is still in flight
      await vi.waitFor(() => expect(store.size()).toBe(1))

      // A mid-send service re-bootstrap re-runs recovery in the same process —
      // it must not mark the live transfer as crashed
      await service.recoverTransfers()

      expect((await store.get('transfer-1'))?.phase).toBe('preparing')
      expect(emittedEvents.find((e) => e.type === 'transfer:failed')).toBeUndefined()

      resolveExecute()
      const result = await pending
      expect(result.phase).toBe('submitted')

      // Once the live window closes, a leftover 'preparing' row from a real
      // crash is failed as before
      await service.recoverTransfers()
      expect((await store.get('transfer-1'))?.phase).toBe('submitted')
    })
  })

  // ─── 120s stuck-sweep ───

  describe('stuck-sweep', () => {
    let counters: { stuckDetected: () => void; stuckConfirmedSettled: () => void }

    function createSweepService(operators: Map<string, TransferOperator>) {
      counters = { stuckDetected: vi.fn(), stuckConfirmedSettled: vi.fn() }
      service = new TransferLifecycleService(store, operators, eventBus, undefined, counters)
    }

    function seedTransfer(overrides: Partial<PendingTransfer> = {}): PendingTransfer {
      const base = createPendingTransfer({
        id: 'sweep-1',
        txId: 'tx-sweep-1',
        direction: 'outgoing',
        finality: 'immediate',
        onExpiry: 'fail',
        transportRef: { protocol: 'mock' },
        now: Date.now(),
      })
      return { ...transitionPhase(base, 'in_transit', Date.now()), ...overrides }
    }

    const STUCK_AGE = { updatedAt: Date.now() - 121_000 }
    const FRESH_AGE = { updatedAt: Date.now() - 1_000 }

    it('applies a local transition without any remote confirm (first-pass local decision)', async () => {
      const operator = makeMockOperator({
        pollLocal: vi.fn().mockResolvedValue('settled' as TransferPhase),
        confirmStuck: vi.fn(),
      })
      createSweepService(new Map([['mock', operator]]))
      await store.create(seedTransfer(STUCK_AGE))

      await service.runStuckSweepOnce()

      expect((await store.get('sweep-1'))?.phase).toBe('settled')
      expect(operator.confirmStuck).not.toHaveBeenCalled()
      expect(counters.stuckDetected).not.toHaveBeenCalled()
      expect(emittedEvents.some((e) => e.type === 'transfer:settled')).toBe(true)
    })

    it('does not confirm transfers younger than the stuck threshold', async () => {
      const operator = makeMockOperator({
        pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
        confirmStuck: vi.fn(),
      })
      createSweepService(new Map([['mock', operator]]))
      await store.create(seedTransfer(FRESH_AGE))

      await service.runStuckSweepOnce()

      expect(operator.pollLocal).toHaveBeenCalledTimes(1)
      expect(operator.confirmStuck).not.toHaveBeenCalled()
      expect(counters.stuckDetected).not.toHaveBeenCalled()
    })

    it('confirms a stuck transfer once and settles it (matrix path + counter)', async () => {
      const operator = makeMockOperator({
        pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
        confirmStuck: vi.fn().mockResolvedValue('settled' as TransferPhase),
      })
      createSweepService(new Map([['mock', operator]]))
      await store.create(seedTransfer(STUCK_AGE))

      await service.runStuckSweepOnce()

      expect(operator.confirmStuck).toHaveBeenCalledTimes(1)
      expect(counters.stuckDetected).toHaveBeenCalledTimes(1)
      expect(counters.stuckConfirmedSettled).toHaveBeenCalledTimes(1)
      expect((await store.get('sweep-1'))?.phase).toBe('settled')
    })

    it('unchanged confirm (user waiting — UNPAID/unredeemed) is not counted (§12 gate)', async () => {
      const operator = makeMockOperator({
        pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
        confirmStuck: vi.fn().mockResolvedValue('in_transit' as TransferPhase),
      })
      createSweepService(new Map([['mock', operator]]))
      await store.create(seedTransfer(STUCK_AGE))

      await service.runStuckSweepOnce()

      expect(counters.stuckDetected).not.toHaveBeenCalled()
      expect(counters.stuckConfirmedSettled).not.toHaveBeenCalled()
      expect((await store.get('sweep-1'))?.phase).toBe('in_transit')
    })

    it('expiry-driven transition (recoverable) transitions but is not counted — lifecycle event', async () => {
      const operator = makeMockOperator({
        pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
        confirmStuck: vi.fn().mockResolvedValue('recoverable' as TransferPhase),
      })
      createSweepService(new Map([['mock', operator]]))
      await store.create(seedTransfer({ ...STUCK_AGE, expiresAt: Date.now() - 1_000 }))

      await service.runStuckSweepOnce()

      expect((await store.get('sweep-1'))?.phase).toBe('recoverable')
      expect(counters.stuckDetected).not.toHaveBeenCalled()
    })

    it('non-terminal advance (PAID observation) is also counted — the only observable form of a receive push miss (re-verification MAJOR)', async () => {
      // checkPayment returns a pre-finalize PAID observation, so a push miss on a device
      // whose receive watcher died shows up only as submitted→awaiting (non-terminal) —
      // counting only terminal transitions would let the gate falsely pass.
      const operator = makeMockOperator({
        pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
        confirmStuck: vi.fn().mockResolvedValue('awaiting_confirmation' as TransferPhase),
      })
      createSweepService(new Map([['mock', operator]]))
      await store.create(seedTransfer(STUCK_AGE))

      await service.runStuckSweepOnce()

      expect((await store.get('sweep-1'))?.phase).toBe('awaiting_confirmation')
      expect(counters.stuckDetected).toHaveBeenCalledTimes(1)
      expect(counters.stuckConfirmedSettled).not.toHaveBeenCalled()
    })

    it('terminal transition near expiry (within 30s skew margin) is treated as a lifecycle event — not counted', async () => {
      const operator = makeMockOperator({
        pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
        confirmStuck: vi.fn().mockResolvedValue('failed' as TransferPhase),
      })
      createSweepService(new Map([['mock', operator]]))
      // Window where the mint returns EXPIRED a few seconds before local expiry
      await store.create(seedTransfer({ ...STUCK_AGE, expiresAt: Date.now() + 10_000 }))

      await service.runStuckSweepOnce()

      expect((await store.get('sweep-1'))?.phase).toBe('failed')
      expect(counters.stuckDetected).not.toHaveBeenCalled()
    })

    it('null confirm (no remote-confirm concept) is not counted as stuck — prevents §12 gate pollution', async () => {
      const operator = makeMockOperator({
        pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
        confirmStuck: vi.fn().mockResolvedValue(null),
      })
      createSweepService(new Map([['mock', operator]]))
      await store.create(seedTransfer(STUCK_AGE))

      await service.runStuckSweepOnce()

      expect(counters.stuckDetected).not.toHaveBeenCalled()
      expect((await store.get('sweep-1'))?.phase).toBe('in_transit')
    })

    it('a throwing confirm is not counted, leaves the transfer untouched, and continues the sweep', async () => {
      const operator = makeMockOperator({
        pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
        confirmStuck: vi
          .fn()
          .mockRejectedValueOnce(new Error('mint down'))
          .mockResolvedValueOnce('settled' as TransferPhase),
      })
      createSweepService(new Map([['mock', operator]]))
      await store.create(seedTransfer({ ...STUCK_AGE, id: 'boom' }))
      await store.create(seedTransfer({ ...STUCK_AGE, id: 'ok', txId: 'tx-ok' }))

      await service.runStuckSweepOnce()

      // A failed confirm isn't evidence of a push miss — no count, no transition, sweep continues
      expect(counters.stuckDetected).toHaveBeenCalledTimes(1) // only 'ok' had a terminal transition
      expect((await store.get('boom'))?.phase).toBe('in_transit')
      expect((await store.get('ok'))?.phase).toBe('settled')
    })

    it('freeze-recovery catch-up tick (gap > 2×period) is rescue-only (uncounted)', async () => {
      vi.useFakeTimers()
      try {
        const operator = makeMockOperator({
          pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
          confirmStuck: vi.fn().mockResolvedValue('settled' as TransferPhase),
        })
        createSweepService(new Map([['mock', operator]]))
        // young at the initial immediate tick — not a rescue target
        await store.create(seedTransfer({ updatedAt: Date.now() - 1_000 }))

        service.startStuckSweep(120_000)
        await vi.advanceTimersByTimeAsync(0)

        // Simulate freeze: timers paused while the clock jumps 10 min → next tick is catch-up
        vi.setSystemTime(Date.now() + 600_000)
        await vi.advanceTimersByTimeAsync(120_000)

        // Rescues (recovers the settlement) but does not count
        expect((await store.get('sweep-1'))?.phase).toBe('settled')
        expect(counters.stuckDetected).not.toHaveBeenCalled()
        service.stopStuckSweep()
      } finally {
        vi.useRealTimers()
      }
    })

    it('immediate first run of startStuckSweep is rescue-only (uncounted) — prevents resume-race pollution', async () => {
      vi.useFakeTimers()
      try {
        const operator = makeMockOperator({
          pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
          confirmStuck: vi.fn().mockResolvedValue('settled' as TransferPhase),
        })
        createSweepService(new Map([['mock', operator]]))
        await store.create(seedTransfer({ updatedAt: Date.now() - 121_000 }))

        service.startStuckSweep(120_000)
        await vi.advanceTimersByTimeAsync(0)

        // Rescues (transitions) but doesn't touch the counters
        expect((await store.get('sweep-1'))?.phase).toBe('settled')
        expect(counters.stuckDetected).not.toHaveBeenCalled()
        expect(counters.stuckConfirmedSettled).not.toHaveBeenCalled()
        service.stopStuckSweep()
      } finally {
        vi.useRealTimers()
      }
    })

    it('stops its own timer at pending-0 and resumes via ensureSweepScheduled', async () => {
      vi.useFakeTimers()
      try {
        const operator = makeMockOperator({
          pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
          confirmStuck: vi.fn().mockResolvedValue(null),
        })
        createSweepService(new Map([['mock', operator]]))
        const listSpy = vi.spyOn(store, 'listActive')

        service.startStuckSweep(120_000)
        await vi.advanceTimersByTimeAsync(0)
        expect(listSpy).toHaveBeenCalledTimes(1) // immediate tick — empty, so the timer stops itself

        await vi.advanceTimersByTimeAsync(360_000)
        expect(listSpy).toHaveBeenCalledTimes(1) // confirms stopped — no periodic firing

        await store.create(seedTransfer(FRESH_AGE))
        service.ensureSweepScheduled() // signals transfer creation
        await vi.advanceTimersByTimeAsync(120_000)
        expect(listSpy).toHaveBeenCalledTimes(2) // resumed

        service.stopStuckSweep()
        await vi.advanceTimersByTimeAsync(360_000)
        expect(listSpy).toHaveBeenCalledTimes(2) // no firing after stop

        service.ensureSweepScheduled()
        await vi.advanceTimersByTimeAsync(360_000)
        expect(listSpy).toHaveBeenCalledTimes(2) // sweep mode off (legacy ks path) — ensure is a no-op
      } finally {
        vi.useRealTimers()
      }
    })

    it('initiateTransfer restarts a self-stopped sweep (creation-path ensure)', async () => {
      vi.useFakeTimers()
      try {
        const operator = makeMockOperator({
          pollLocal: vi.fn().mockImplementation(async (t: PendingTransfer) => t.phase),
        })
        createSweepService(new Map([['mock', operator]]))
        const listSpy = vi.spyOn(store, 'listActive')

        service.startStuckSweep(120_000)
        await vi.advanceTimersByTimeAsync(0) // empty, so it stops

        const intent: TransferIntent = {
          txId: 'tx-new',
          accountId: 'https://mint',
          amount: amount(100, 'sat'),
        }
        await service.initiateTransfer(intent, 'mock')
        await vi.advanceTimersByTimeAsync(120_000)

        expect(listSpy.mock.calls.length).toBeGreaterThanOrEqual(2)
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
