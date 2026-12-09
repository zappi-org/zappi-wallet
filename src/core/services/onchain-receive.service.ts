import type {
  OnchainReceiveOptions,
  OnchainReceiveUseCase,
} from '@/core/ports/driving/onchain-receive.usecase'
import type { OnchainDepositGateway } from '@/core/ports/driven/onchain-deposit-gateway.port'
import type { TransactionRepository } from '@/core/ports/driven/transaction.repository.port'
import type { EventBus } from '@/core/events/event-bus'
import type { DomainEvent } from '@/core/events/domain-events'
import { toNumber } from '@/core/domain/amount'
import { MAX_AMOUNT_SATS, formatBip21 } from '@/core/domain/bip21'
import {
  buildOnchainDepositTransaction,
  claimableSats,
  onchainDepositTxId,
  pickReusableAddress,
  type OnchainDepositAddress,
  type OnchainDepositClaim,
} from '@/core/domain/onchain-deposit'
import {
  OnchainReceiveInvalidAmountError,
  OnchainReceiveUnsupportedError,
} from '@/core/errors'

export interface OnchainReceiveServiceDeps {
  gateway: OnchainDepositGateway
  transactions: TransactionRepository
  eventBus: EventBus
  clock?: () => number
}

export class OnchainReceiveService implements OnchainReceiveUseCase {
  private readonly gateway: OnchainDepositGateway
  private readonly transactions: TransactionRepository
  private readonly eventBus: EventBus
  private readonly clock: () => number
  private readonly accountChains = new Map<string, Promise<unknown>>()
  private readonly inFlight = new Set<string>()
  private stopRecording?: () => void

  constructor(deps: OnchainReceiveServiceDeps) {
    this.gateway = deps.gateway
    this.transactions = deps.transactions
    this.eventBus = deps.eventBus
    this.clock = deps.clock ?? Date.now
  }

  async getDepositAddress(
    accountId: string,
    opts?: OnchainReceiveOptions,
  ): Promise<{ address: OnchainDepositAddress; uri: string }> {
    // Validate before any gateway call, so a bad amount never creates an address.
    if (opts?.amountSats !== undefined) assertValidAmountSats(opts.amountSats)

    return this.serialize(accountId, async () => {
      if (!(await this.gateway.isSupported(accountId))) {
        throw new OnchainReceiveUnsupportedError()
      }
      const addresses = await this.gateway.listAddresses(accountId, { refresh: true })
      const address =
        pickReusableAddress(addresses, accountId, this.clock()) ??
        (await this.gateway.createAddress(accountId))
      return { address, uri: formatBip21(address.address, opts) }
    })
  }

  async sync(accountId: string): Promise<number> {
    return this.serialize(accountId, async () => {
      let recorded = 0
      for (const claim of await this.gateway.listClaims(accountId)) {
        if (claim.accountId === accountId && (await this.recordClaim(claim))) recorded++
      }
      for (const address of await this.gateway.listAddresses(accountId, { refresh: true })) {
        if (claimableSats(address) <= 0n) continue
        for (const claim of await this.gateway.claim(address.id, accountId)) {
          if (claim.accountId === accountId && (await this.recordClaim(claim))) recorded++
        }
      }
      return recorded
    })
  }

  async isSupported(accountId: string): Promise<boolean> {
    return this.gateway.isSupported(accountId)
  }

  start(): () => void {
    let stop = this.stopRecording
    if (!stop) {
      const unsubscribe = this.gateway.onClaimed((claim) => {
        void this.recordClaim(claim).catch((error) =>
          console.error('Failed to record onchain deposit claim', error),
        )
      })
      let active = true
      stop = () => {
        if (!active) return
        active = false
        unsubscribe()
        if (this.stopRecording === stop) this.stopRecording = undefined
      }
      this.stopRecording = stop
    }
    return stop
  }

  /** Concurrent work for one account is chained, so it never runs twice at once. */
  private serialize<T>(accountId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.accountChains.get(accountId) ?? Promise.resolve()
    const result = previous.then(task, task)
    const tail = result.catch(() => undefined)
    this.accountChains.set(accountId, tail)
    void tail.then(() => {
      if (this.accountChains.get(accountId) === tail) this.accountChains.delete(accountId)
    })
    return result
  }

  /** True when a NEW transaction was recorded. Single-flight per depositId. */
  private async recordClaim(claim: OnchainDepositClaim): Promise<boolean> {
    const txId = onchainDepositTxId(claim.depositId)
    if (this.inFlight.has(txId)) return false
    this.inFlight.add(txId)
    try {
      if (await this.transactions.getById(txId)) return false

      await this.transactions.save(buildOnchainDepositTransaction(claim))
      this.emit({
        type: 'receive:settled',
        payload: {
          requestId: txId,
          amount: toNumber(claim.amount),
          accountId: claim.accountId,
          method: 'onchain',
          isSwapStep: false,
          metadata: { address: claim.address, addressId: claim.addressId },
        },
      })
      this.emit({
        type: 'transactions:changed',
        payload: { reason: 'onchain-deposit', txId },
      })
      return true
    } finally {
      this.inFlight.delete(txId)
    }
  }

  /** A throwing handler must not undo a saved transaction. */
  private emit(event: DomainEvent): void {
    try {
      this.eventBus.emit(event)
    } catch (error) {
      console.error('Failed to emit onchain deposit event', error)
    }
  }
}

function assertValidAmountSats(amountSats: number): void {
  if (!Number.isSafeInteger(amountSats) || amountSats <= 0 || amountSats > MAX_AMOUNT_SATS) {
    throw new OnchainReceiveInvalidAmountError(
      `Invalid onchain receive amount: ${amountSats} sats`,
    )
  }
}
