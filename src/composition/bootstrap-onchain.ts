import { sha256 } from '@noble/hashes/sha2.js'
import { OnchainReceiveService } from '@/core/services/onchain-receive.service'
import type { OnchainReceiveUseCase } from '@/core/ports/driving/onchain-receive.usecase'
import type { EventBus } from '@/core/events/event-bus'
import type { TransactionRepository } from '@/core/ports/driven/transaction.repository.port'
import { createCashuOnchainDepositGateway } from '@/modules/cashu'
import { isSameMintUrl } from '@/core/domain/mint-url'
import { useAppStore } from '@/store'
import { resolveOnchainNetworks } from './onchain-config'

/** coco normalises the mint url; record the app's own account key instead of its notation. */
const resolveAccountId = (mintUrl: string): string =>
  useAppStore.getState().settings.mints.find((mint) => isSameMintUrl(mint, mintUrl)) ?? mintUrl

/** Wires the onchain receive use case: sha256 + build networks are resolved here. */
export function assembleOnchainReceive(deps: {
  eventBus: EventBus
  txRepo: TransactionRepository
}): { onchainReceive: OnchainReceiveUseCase } {
  const allowedNetworks = resolveOnchainNetworks({
    prod: import.meta.env.PROD,
    override: import.meta.env.VITE_ZAPPI_ONCHAIN_NETWORKS,
  })
  const gateway = createCashuOnchainDepositGateway({ sha256, allowedNetworks, resolveAccountId })
  const onchainReceive = new OnchainReceiveService({
    gateway,
    transactions: deps.txRepo,
    eventBus: deps.eventBus,
  })
  return { onchainReceive }
}
