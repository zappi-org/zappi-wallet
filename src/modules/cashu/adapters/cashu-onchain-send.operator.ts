/**
 * CashuOnchainSendOperator — TransferOperator for onchain sends (protocol 'onchain').
 *
 * prepare reserves proofs via the SDK; execute submits the melt and returns
 * pending (the mint broadcasts and mines asynchronously). There is no observable
 * "broadcast" state, so pending maps to awaiting_confirmation — never in_transit,
 * and never failed from elapsed time (an outage leaves the funds locked with an
 * unknown outcome; only the SDK reports terminal states).
 */

import type { TransferIntent, TransferOperator } from '@/core/ports/driven/transfer-operator.port'
import {
  createPendingTransfer,
  transitionPhase,
  type PendingTransfer,
  type TransferPhase,
} from '@/core/domain/pending-transfer'
import { OnchainSendInvalidRequestError } from '@/core/errors'
import { withMintCycleLock } from '../internal/mint-cycle-lock'
import type {
  OnchainMeltOpState,
  OnchainMeltQuoteRecord,
  OnchainSendSupport,
} from '../internal/cashu-onchain-send'

export interface OnchainSendOperatorBackend {
  prepareOnchainMelt(
    mintUrl: string,
    quoteId: string,
    feeIndex: number,
  ): Promise<{ operationId: string; feeReserveSats: number; amountSats: number }>
  executeOnchainMelt(operationId: string): Promise<OnchainMeltOpState>
  getOnchainMeltState(operationId: string, opts: { refresh: boolean }): Promise<OnchainMeltOpState>
}

// Keeps the backend contract visible where the operator is constructed.
export type { OnchainMeltQuoteRecord, OnchainSendSupport }

interface OnchainMeltRef {
  type: 'onchain-melt'
  quoteId: string
  operationId: string
  address?: string
  mintUrl: string
  feeId: number
  feeReserve: number
  destination?: string
  memo?: string
  outpoint?: string
  txid?: string
  effectiveFee?: number
}

export class CashuOnchainSendOperator implements TransferOperator {
  readonly protocol = 'onchain'
  /** Out of scope: an executed melt cannot be reclaimed (the SDK refuses). */
  readonly reclaim = undefined

  constructor(private readonly backend: OnchainSendOperatorBackend) {}

  async prepare(intent: TransferIntent): Promise<PendingTransfer> {
    const quoteId = intent.options?.quoteId
    const feeId = intent.options?.feeId
    if (typeof quoteId !== 'string' || quoteId === '' || !Number.isSafeInteger(feeId)) {
      throw new OnchainSendInvalidRequestError(
        'Onchain send intent needs a quoteId and an integer feeId',
      )
    }

    // prepare only — never hold the mint lock across execute
    const prepared = await withMintCycleLock(intent.accountId, () =>
      this.backend.prepareOnchainMelt(intent.accountId, quoteId, feeId as number),
    )

    return createPendingTransfer({
      id: crypto.randomUUID(),
      txId: intent.txId,
      direction: 'outgoing',
      finality: 'deferred',
      onExpiry: 'fail',
      transportRef: {
        type: 'onchain-melt',
        quoteId,
        operationId: prepared.operationId,
        address: intent.recipient,
        mintUrl: intent.accountId,
        feeId: feeId as number,
        feeReserve: prepared.feeReserveSats,
        destination: intent.displayDestination,
        memo: intent.memo,
      } satisfies OnchainMeltRef,
      amount: prepared.amountSats,
      now: Date.now(),
    })
  }

  async execute(transfer: PendingTransfer): Promise<PendingTransfer> {
    const ref = transfer.transportRef as OnchainMeltRef
    const state = await this.backend.executeOnchainMelt(ref.operationId)

    if (state.state === 'finalized') {
      // Only an immediately finalized execute carries the outpoint; a later
      // finalization is recorded by the composition-level melt observer.
      return transitionPhase(
        { ...transfer, transportRef: withOutpoint(ref, state) },
        'settled',
        Date.now(),
      )
    }
    if (isFailure(state)) return transitionPhase(transfer, 'failed', Date.now())
    // Any other non-failure state (pending, executing, rolling_back, unknown) means
    // the melt has started: 'preparing' is never polled, so never leave it there.
    if (state.state === 'prepared') return transfer
    return transitionPhase(transfer, 'awaiting_confirmation', Date.now())
  }

  /** Remote check of the melt operation. */
  async poll(transfer: PendingTransfer): Promise<TransferPhase> {
    return this.refreshPhase(transfer, true)
  }

  /** Zero-network local read of the melt operation. */
  async pollLocal(transfer: PendingTransfer): Promise<TransferPhase> {
    return this.refreshPhase(transfer, false)
  }

  /** One remote check for a stuck transfer. */
  async confirmStuck(transfer: PendingTransfer): Promise<TransferPhase | null> {
    return this.refreshPhase(transfer, true)
  }

  private async refreshPhase(transfer: PendingTransfer, refresh: boolean): Promise<TransferPhase> {
    const ref = transfer.transportRef as OnchainMeltRef
    let state: OnchainMeltOpState
    try {
      state = await this.backend.getOnchainMeltState(ref.operationId, { refresh })
    } catch {
      // A read failure says nothing about the melt; keep the current phase.
      return transfer.phase
    }
    if (state.state === 'finalized') return 'settled'
    if (isFailure(state)) return 'failed'
    // A non-terminal unknown state still means started: get out of 'preparing'
    // (not in listActive) so the sweep keeps polling it.
    if (transfer.phase === 'preparing') return 'awaiting_confirmation'
    return transfer.phase
  }

  /** Final outpoint/txid/fee, persisted on settle; a read error keeps the old ref. */
  async settledRef(transfer: PendingTransfer): Promise<unknown> {
    const ref = transfer.transportRef as OnchainMeltRef
    try {
      let state = await this.backend.getOnchainMeltState(ref.operationId, { refresh: false })
      if (state.state !== 'finalized') {
        // The local op can lag coco's finalization handler: ask the mint once.
        state = await this.backend.getOnchainMeltState(ref.operationId, { refresh: true })
      }
      return withOutpoint(ref, state)
    } catch {
      return ref
    }
  }

  /** Local state only; null = unknown, the lifecycle keeps its default (fail). */
  async recoverPreparing(transfer: PendingTransfer): Promise<TransferPhase | null> {
    const ref = transfer.transportRef as OnchainMeltRef
    let state: OnchainMeltOpState
    try {
      state = await this.backend.getOnchainMeltState(ref.operationId, { refresh: false })
    } catch {
      return null
    }
    if (state.state === 'finalized') return 'settled'
    if (isFailure(state)) return 'failed'
    // Nothing was sent (or nothing started): the startup sweep cancels a prepared op.
    if (state.state === 'prepared' || state.state === 'init') return null
    return 'awaiting_confirmation'
  }
}

function isFailure(state: OnchainMeltOpState): boolean {
  return state.state === 'failed' || state.state === 'rolled_back'
}

function withOutpoint(ref: OnchainMeltRef, state: OnchainMeltOpState): OnchainMeltRef {
  return {
    ...ref,
    ...(state.outpoint !== undefined && {
      outpoint: state.outpoint,
      txid: state.outpoint.split(':')[0],
    }),
    ...(state.effectiveFeeSats !== undefined && { effectiveFee: state.effectiveFeeSats }),
  }
}
