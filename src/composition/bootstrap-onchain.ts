import { sha256 } from '@noble/hashes/sha2.js'
import { OnchainReceiveService } from '@/core/services/onchain-receive.service'
import { OnchainSendService } from '@/core/services/onchain-send.service'
import type { OnchainReceiveUseCase } from '@/core/ports/driving/onchain-receive.usecase'
import type { OnchainSendUseCase } from '@/core/ports/driving/onchain-send.usecase'
import type { TransferLifecycleService } from '@/core/services/transfer-lifecycle.service'
import type { EventBus } from '@/core/events/event-bus'
import type { TransactionRepository } from '@/core/ports/driven/transaction.repository.port'
import {
  createCashuOnchainDepositGateway,
  createCashuOnchainSendGateway,
} from '@/modules/cashu'
import { isSameMintUrl } from '@/core/domain/mint-url'
import { useAppStore } from '@/store'
import { resolveOnchainNetworks } from './onchain-config'

/** Single sha256 for both onchain directions (address parsing/validation). */
export const onchainSha256 = sha256

/** Build-network policy, read lazily so tests can stub the env per call. */
export function resolveBuildNetworks() {
  return resolveOnchainNetworks({
    prod: import.meta.env.PROD,
    override: import.meta.env.VITE_ZAPPI_ONCHAIN_NETWORKS,
  })
}

/** coco normalises the mint url; record the app's own account key instead of its notation. */
const resolveAccountId = (mintUrl: string): string =>
  useAppStore.getState().settings.mints.find((mint) => isSameMintUrl(mint, mintUrl)) ?? mintUrl

/** Wires the onchain receive use case: sha256 + build networks are resolved here. */
export function assembleOnchainReceive(deps: {
  eventBus: EventBus
  txRepo: TransactionRepository
}): { onchainReceive: OnchainReceiveUseCase } {
  const allowedNetworks = resolveBuildNetworks()
  const gateway = createCashuOnchainDepositGateway({
    sha256: onchainSha256,
    allowedNetworks,
    resolveAccountId,
  })
  const onchainReceive = new OnchainReceiveService({
    gateway,
    transactions: deps.txRepo,
    eventBus: deps.eventBus,
  })
  return { onchainReceive }
}

/** Wires the onchain send use case; the operator is registered by bootstrap-transfer. */
export function assembleOnchainSend(deps: {
  transferLifecycle: TransferLifecycleService
}): { onchainSend: OnchainSendUseCase } {
  const gateway = createCashuOnchainSendGateway({
    sha256: onchainSha256,
    allowedNetworks: resolveBuildNetworks(),
  })
  return {
    onchainSend: new OnchainSendService({
      gateway,
      transfers: deps.transferLifecycle,
    }),
  }
}
