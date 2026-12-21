/**
 * CashuBolt12Adapter — PaymentMethodAdapter for paying BOLT12 offers (melt).
 *
 * Send-only. Receiving through a reusable offer is a different lifecycle (the
 * offer outlives every payment) and is not modelled here.
 *
 * An offer can be paid any number of times, so nothing in this adapter treats a
 * repeated destination as a duplicate: every send is its own melt operation.
 * Takes its backend via DI so it doesn't depend on the Coco SDK directly.
 */

import type {
  PaymentMethodAdapter,
  SendParams,
  PreparedPayment,
  ExecutingPayment,
  ReceiveParams,
  ReceiveRequest,
  FeeEstimate,
  RecoveryReport,
} from '@/core/ports/driven/payment-method.port'
import type { Amount } from '@/core/domain/amount'
import { sat, toNumber, amount as amt } from '@/core/domain/amount'
import type { TransferOperator, TransferIntent } from '@/core/ports/driven/transfer-operator.port'
import type { PendingTransfer, TransferPhase } from '@/core/domain/pending-transfer'
import { createPendingTransfer, transitionPhase, isExpired } from '@/core/domain/pending-transfer'
import { withMintCycleLock } from '../internal/mint-cycle-lock'
import type { LightningBackend } from './cashu-bolt11.adapter'

// ─── Backend interface (for DI) ───

export interface Bolt12Backend
  extends Pick<
    LightningBackend,
    'executeMelt' | 'rollbackMelt' | 'checkMelt' | 'refreshMelt' | 'recoverPendingMelts'
  > {
  /**
   * `amountSats` is required for amountless offers. Omit it (or pass 0) for an
   * offer that carries its own amount.
   */
  prepareMeltBolt12(mintUrl: string, offer: string, amountSats?: number): Promise<{
    operationId: string
    quoteId: string
    amount: number
    fee_reserve: number
    swap_fee: number
    unit: string
  }>
}

// ─── Adapter ───

export class CashuBolt12Adapter implements PaymentMethodAdapter, TransferOperator {
  readonly id = 'cashu:bolt12'
  readonly moduleId = 'cashu'
  readonly protocol = 'bolt12'
  readonly supportedUnits = ['sat']
  readonly capabilities = {
    canSend: true,
    canReceive: false,
    canEstimateFee: true,
  }

  private preparingPayments = new Map<string, { operationId: string; unit: string }>()

  constructor(private backend: Bolt12Backend) { }

  // ─── TransferOperator (Outgoing) ───

  async prepare(intent: TransferIntent): Promise<PendingTransfer> {
    // prepare only — never hold the mint lock across execute
    const op = await withMintCycleLock(intent.accountId, () =>
      this.backend.prepareMeltBolt12(intent.accountId, intent.recipient!, toNumber(intent.amount)),
    )

    return createPendingTransfer({
      id: crypto.randomUUID(),
      txId: intent.txId,
      direction: 'outgoing',
      finality: 'immediate',
      onExpiry: 'fail',
      transportRef: {
        type: 'bolt12-melt',
        quoteId: op.quoteId,
        operationId: op.operationId,
        request: intent.recipient,
        mintUrl: intent.accountId,
        feeReserve: op.fee_reserve,
        // Archive fields — the tx bridge writes these onto the record.
        destination: intent.displayDestination,
        memo: intent.memo,
      },
      now: Date.now(),
      amount: op.amount,
    })
  }

  async execute(transfer: PendingTransfer): Promise<PendingTransfer> {
    const ref = transfer.transportRef as { operationId: string }
    const result = await this.backend.executeMelt(ref.operationId)

    if (result.preimage || result.state === 'PAID' || result.state === 'finalized') {
      const updatedRef = {
        ...ref,
        ...(result.preimage && { preimage: result.preimage }),
        ...(result.effectiveFee != null && { effectiveFee: result.effectiveFee }),
      }
      return transitionPhase({ ...transfer, transportRef: updatedRef }, 'settled', Date.now())
    }

    if (result.state === 'rolled_back' || result.state === 'rolling_back') {
      return transitionPhase(transfer, 'failed', Date.now())
    }

    return transitionPhase(transfer, 'in_transit', Date.now())
  }

  async poll(transfer: PendingTransfer): Promise<TransferPhase> {
    const ref = transfer.transportRef as { operationId: string }
    const status = await this.backend.checkMelt(ref.operationId)
    return this.mapMeltState(status, transfer)
  }

  /** checkMelt is a local repo read, so it also serves as the zero-network first pass. */
  async pollLocal(transfer: PendingTransfer): Promise<TransferPhase> {
    return this.poll(transfer)
  }

  /** One remote check for a stuck melt: `refresh` syncs the real remote state. */
  async confirmStuck(transfer: PendingTransfer): Promise<TransferPhase | null> {
    const ref = transfer.transportRef as { operationId: string }
    const refreshed = await this.backend.refreshMelt(ref.operationId)
    return this.mapMeltState(refreshed, transfer)
  }

  private mapMeltState(
    status: { state: string; preimage?: string; error?: string },
    transfer: PendingTransfer,
  ): TransferPhase {
    if (status.preimage || status.state === 'PAID' || status.state === 'finalized') {
      return 'settled'
    }
    if (status.state === 'rolled_back' || status.state === 'rolling_back' || status.error) {
      return 'failed'
    }
    if (isExpired(transfer)) {
      return 'failed'
    }
    return 'in_transit'
  }

  // ─── Send ───

  async estimateFee(params: SendParams): Promise<FeeEstimate> {
    // Serialized with every other proof-reserving cycle on this mint
    return withMintCycleLock(params.accountId, async () => {
      let meltOp: Awaited<ReturnType<Bolt12Backend['prepareMeltBolt12']>> | null = null

      try {
        meltOp = await this.backend.prepareMeltBolt12(
          params.accountId,
          params.destination!,
          toNumber(params.amount),
        )
        const fee = meltOp.fee_reserve + meltOp.swap_fee
        await this.backend.rollbackMelt(meltOp.operationId, 'fee estimation only')
        return { fee: sat(fee), method: 'lightning', protocol: 'bolt12' }
      } catch (error) {
        if (meltOp) {
          await this.backend.rollbackMelt(meltOp.operationId, 'fee estimation failed').catch(() => { })
        }
        throw error
      }
    })
  }

  async prepareSend(params: SendParams): Promise<PreparedPayment> {
    const meltOp = await withMintCycleLock(params.accountId, () =>
      this.backend.prepareMeltBolt12(params.accountId, params.destination!, toNumber(params.amount)),
    )
    const fee = meltOp.fee_reserve + meltOp.swap_fee

    this.preparingPayments.set(meltOp.operationId, {
      operationId: meltOp.operationId,
      unit: meltOp.unit,
    })

    return {
      id: meltOp.operationId,
      method: 'lightning',
      protocol: 'bolt12',
      amount: sat(meltOp.amount),
      fee: sat(fee),
      memo: params.memo,
    }
  }

  async executeSend(preparedId: string): Promise<ExecutingPayment> {
    const pending = this.preparingPayments.get(preparedId)
    if (!pending) {
      throw new Error(`No pending payment: ${preparedId}`)
    }

    const result = await this.backend.executeMelt(preparedId)

    let effectiveFee: Amount | undefined
    if (result.state === 'finalized' && result.effectiveFee !== undefined) {
      effectiveFee = amt(result.effectiveFee, pending.unit as 'sat' | 'msat' | 'usd' | 'eur')
    }

    this.preparingPayments.delete(preparedId)

    return {
      id: preparedId,
      state: result.state,
      data: result.preimage ? { preimage: result.preimage } : undefined,
      effectiveFee,
    }
  }

  async cancelPrepared(preparedId: string): Promise<void> {
    await this.preparingPayments.delete(preparedId)
    await this.backend.rollbackMelt(preparedId, 'cancelled by user')
  }

  async reclaimFailed(operationId: string): Promise<void> {
    await this.backend.rollbackMelt(operationId, 'reclaim failed operation')
  }

  // ─── Redeem / receive (not supported) ───

  canRedeem(_input: string): boolean {
    return false
  }

  async createReceiveRequest(_params: ReceiveParams): Promise<ReceiveRequest> {
    throw new Error('BOLT12 receive is not supported by this adapter')
  }

  // ─── Recovery ───

  async recoverPending(): Promise<RecoveryReport> {
    const melts = await this.backend.recoverPendingMelts().catch(() => ({ recovered: 0, failed: 0 }))
    return { recovered: melts.recovered, failed: melts.failed }
  }
}
