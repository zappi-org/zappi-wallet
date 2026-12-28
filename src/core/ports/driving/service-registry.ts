/**
 * ServiceRegistry — the set of driving-port interfaces.
 *
 * Provided to the UI via hooks/service-context.tsx.
 * No driven ports. No optional methods.
 * Hooks reach every feature through this interface alone.
 */

import type { EventBus } from '@/core/events/event-bus'
import type { PaymentUseCase } from '@/core/ports/driving/payment.usecase'
import type { BalanceUseCase } from '@/core/ports/driving/balance.usecase'
import type { SwapUseCase } from '@/core/ports/driving/swap.usecase'
import type { ContactUseCase } from '@/core/ports/driving/contact.usecase'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'
import type { FriendPaymentRequestUseCase } from '@/core/ports/driving/friend-payment-request.usecase'
import type { FriendPaymentRequestSenderUseCase } from '@/core/ports/driving/friend-payment-request-sender.usecase'
import type { InputRouterUseCase } from '@/core/ports/driving/input-router.usecase'
import type { AddressResolverUseCase } from '@/core/ports/driving/address-resolver.usecase'
import type { ProfileUseCase } from '@/core/ports/driving/profile.usecase'
import type { RecoveryUseCase } from '@/core/ports/driving/recovery.usecase'
import type { RecoverySchedulerUseCase } from '@/core/ports/driving/recovery-scheduler.usecase'
import type { IncomingPaymentUseCase } from '@/core/ports/driving/incoming-payment.usecase'
import type { PendingItemsUseCase } from '@/core/ports/driving/pending-items.usecase'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import type { IncomingReviewQueue } from '@/core/ports/driven/incoming-review-queue.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { MintMetadataUseCase } from '@/core/ports/driving/mint-metadata.usecase'
import type { MintHealthUseCase } from '@/core/ports/driving/mint-health.usecase'
import type { MintInfoUseCase } from '@/core/ports/driving/mint-info.usecase'
import type { CryptoUseCase } from '@/core/ports/driving/crypto.usecase'
import type { ReceiveRequestUseCase } from '@/core/ports/driving/receive-request.usecase'
import type { ReclaimUseCase } from '@/core/ports/driving/reclaim.usecase'
import type { TransactionMgmtUseCase } from '@/core/ports/driving/transaction-mgmt.usecase'
import type { InputParserUseCase } from '@/core/ports/driving/input-parser.usecase'
import type { PaymentRequestUseCase } from '@/core/ports/driving/payment-request.usecase'
import type { RoutingUseCase } from '@/core/ports/driving/routing.usecase'
import type { PaymentAliasUseCase } from '@/core/ports/driving/payment-alias.usecase'
import type { TrustRegistry } from '@/core/ports/driving/trust-registry.usecase'
import type { SupportUseCase } from '@/core/ports/driving/support.usecase'
import type { NostrDirectPaymentUseCase } from '@/core/ports/driving/nostr-direct-payment.usecase'
import type { ExternalWalletRecoveryUseCase } from '@/core/ports/driving/external-wallet-recovery.usecase'
import type { UsageStatsUseCase } from '@/core/ports/driving/usage-stats.usecase'
import type { DiagnosticsUseCase } from '@/core/ports/driving/diagnostics.usecase'
import type { SwapOutUseCase } from '@/core/ports/driving/swap-out.usecase'
import type { TransferLifecycleService } from '@/core/services/transfer-lifecycle.service'
import type { WebPushAdapter } from '@/adapters/runtime/web-push.adapter'
import type { PushDevToolsAdapter } from '@/adapters/runtime/push-dev-tools.adapter'

export interface ServiceRegistry {
  readonly eventBus: EventBus
  readonly payment: PaymentUseCase
  readonly balance: BalanceUseCase
  readonly swap: SwapUseCase
  readonly contact: ContactUseCase
  readonly relation: RelationUseCase
  readonly friendPaymentRequest: FriendPaymentRequestUseCase
  readonly friendPaymentRequester: FriendPaymentRequestSenderUseCase
  readonly inputRouter: InputRouterUseCase
  readonly addressResolver: AddressResolverUseCase
  readonly profile: ProfileUseCase
  readonly recovery: RecoveryUseCase
  /** recoverAll broken into behaviors — reconcile/targeted/drain/full */
  readonly recoveryScheduler: RecoverySchedulerUseCase
  readonly incomingPayment: IncomingPaymentUseCase
  readonly processedStore: ProcessedStore
  /** Durable removal path for review approve/reject/drain — the adapter syncs the Zustand mirror */
  readonly incomingReviewQueue: IncomingReviewQueue
  readonly nostrGateway: NostrGateway
  readonly pendingItems: PendingItemsUseCase
  readonly mintMetadata: MintMetadataUseCase
  readonly mintHealth: MintHealthUseCase
  /** Raw NUT-06 info for detail screens — 24h cache first, fresh=probe */
  readonly mintInfo: MintInfoUseCase
  readonly crypto: CryptoUseCase
  readonly receiveRequest: ReceiveRequestUseCase
  readonly reclaim: ReclaimUseCase
  readonly transactionMgmt: TransactionMgmtUseCase
  readonly inputParser: InputParserUseCase
  readonly paymentRequest: PaymentRequestUseCase
  readonly routing: RoutingUseCase
  readonly paymentAlias: PaymentAliasUseCase
  readonly trustRegistry: TrustRegistry
  readonly support: SupportUseCase
  readonly nostrDirectPayment: NostrDirectPaymentUseCase
  readonly externalWalletRecovery: ExternalWalletRecoveryUseCase
  /** Diagnostics counter reads — DiagnosticsPage only */
  readonly diagnostics: DiagnosticsUseCase
  readonly transferLifecycle: TransferLifecycleService
  readonly swapOut: SwapOutUseCase
  /** Anonymous opt-in flow statistics; inert unless enabled (see docs/usage-stats.md). */
  readonly usageStats: UsageStatsUseCase
  /** Background wake-up hints for incoming payments (settings toggle + observer) */
  readonly pushNotifications: WebPushAdapter
  /** Dev-only push diagnostics; populated only when import.meta.env.DEV. */
  readonly pushDevTools?: PushDevToolsAdapter
}
