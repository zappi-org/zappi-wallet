import { sha256 } from '@noble/hashes/sha2.js'
import { OnchainReceiveService } from '@/core/services/onchain-receive.service'
import type { OnchainReceiveUseCase } from '@/core/ports/driving/onchain-receive.usecase'
import type { EventBus } from '@/core/events/event-bus'
import type { TransactionRepository } from '@/core/ports/driven/transaction.repository.port'
import { createCashuOnchainDepositGateway } from '@/modules/cashu'
import { resolveOnchainNetworks } from './onchain-config'

/** Wires the onchain receive use case: sha256 + build networks are resolved here. */
export function assembleOnchainReceive(deps: {
  eventBus: EventBus
  txRepo: TransactionRepository
}): { onchainReceive: OnchainReceiveUseCase } {
  const allowedNetworks = resolveOnchainNetworks({
    prod: import.meta.env.PROD,
    override: import.meta.env.VITE_ZAPPI_ONCHAIN_NETWORKS,
  })
  const gateway = createCashuOnchainDepositGateway({ sha256, allowedNetworks })
  const onchainReceive = new OnchainReceiveService({
    gateway,
    transactions: deps.txRepo,
    eventBus: deps.eventBus,
  })
  return { onchainReceive }
}
