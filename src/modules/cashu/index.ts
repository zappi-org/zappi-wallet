export { classifyCashuError } from './internal/classify-error'

// Public API for Cashu module operations
// External code accesses via @/modules/cashu/ instead of @/coco/
export {
  getCocoManager,
  deleteCocoData,
  enableWatchers,
  recheckPendingMintQuotes,
  getMintQuote,
  abandonMintQuote,
  removeMintFromCoco,
} from './internal/coco-sdk'

export {
  getActivePendingQuotes,
  prepareSend,
  executeSend,
  rollbackSend,
  prepareMelt,
  executeMelt,
  rollbackMelt,
  createMintQuote,
  redeemMintQuote,
  type LockingCondition,
} from './internal/cashu-backend'
export type { MetadataStore } from './internal/metadata-store'
// clearWalletCache removed — was a no-op function (cashu-ts wallet cache no longer used)
export { isSwapQuote, markQuoteAsSwap, unmarkQuoteAsSwap } from './internal/swap-quote-tracker'
export { setCachedMnemonic, clearCachedMnemonic, injectSeedCache } from './internal/seed-getter'
export { createExternalMnemonicRecovery } from './internal/external-mnemonic-recovery'

// Additional cashu-backend exports
export {
  restoreWallet,
  addMint,
  decodeTokenForPaymentPayload,
  getMintInfoFromCoco,
  getMintOpStateLocal,
  requeuePaidMintQuotesInCoco,
  runCocoRecoverySweeps,
  getSendRecoveryOps,
} from './internal/cashu-backend'

// Recovery behavior units — for RecoveryScheduler wiring
export {
  reconcileCashu,
  recoverLegacySendTokens,
} from './internal/cashu-recovery'
export { redeemPendingReceivedTokens } from './internal/offline-token-recovery'

// Onchain receive gateway — composition supplies sha256 and the allowed networks
import { CashuOnchainDepositAdapter } from './adapters/cashu-onchain-deposit.adapter'
import type { CashuOnchainDepositAdapterDeps } from './adapters/cashu-onchain-deposit.adapter'
import {
  claimOnchainQuote,
  createOnchainQuote,
  isOnchainReceiveSupported,
  listOnchainClaims,
  listOnchainQuotes,
  onOnchainClaimed,
} from './internal/cashu-onchain-deposit'

export function createCashuOnchainDepositGateway(
  deps: CashuOnchainDepositAdapterDeps,
): CashuOnchainDepositAdapter {
  return new CashuOnchainDepositAdapter(
    {
      isOnchainReceiveSupported,
      createOnchainQuote,
      listOnchainQuotes,
      claimOnchainQuote,
      listOnchainClaims,
      onOnchainClaimed,
    },
    deps,
  )
}

// Onchain send gateway + transfer operator — composition supplies sha256 and networks
import { CashuOnchainSendGateway } from './adapters/cashu-onchain-send.adapter'
import type { CashuOnchainSendGatewayDeps } from './adapters/cashu-onchain-send.adapter'
import { CashuOnchainSendOperator } from './adapters/cashu-onchain-send.operator'
import {
  createOnchainMeltQuote,
  executeOnchainMelt,
  getOnchainMeltState,
  getOnchainSendSupport,
  prepareOnchainMelt,
} from './internal/cashu-onchain-send'

export function createCashuOnchainSendGateway(
  deps: CashuOnchainSendGatewayDeps,
): CashuOnchainSendGateway {
  return new CashuOnchainSendGateway({ getOnchainSendSupport, createOnchainMeltQuote }, deps)
}

// The operator takes its backend via DI like the deposit adapter.
export { CashuOnchainSendOperator }

export function createCashuOnchainSendOperator(): CashuOnchainSendOperator {
  return new CashuOnchainSendOperator({
    prepareOnchainMelt,
    executeOnchainMelt,
    getOnchainMeltState,
  })
}
