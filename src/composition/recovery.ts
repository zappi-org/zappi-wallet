/**
 * Composition root for RecoveryUseCase
 */

import { AnchorStoreAdapter } from '@/adapters/storage/anchor-store.adapter'
import { RecoveryStoreAdapter } from '@/adapters/storage/recovery-store.adapter'
import { FailedIncomingStoreAdapter } from '@/adapters/storage/failed-incoming-store.adapter'
import { TokenReceiverAdapter } from './token-receiver.adapter'
import { RecoveryService } from '@/core/services/recovery.service'
import type { RecoveryUseCase } from '@/core/ports/driving/recovery.usecase'
import type { RecoveryStore } from '@/core/ports/driven/recovery-store.port'
import type { ProcessedStore } from '@/core/ports/driven/processed-store.port'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { PaymentUseCase } from '@/core/ports/driving/payment.usecase'
import type { ReceiveRequestUseCase } from '@/core/ports/driving/receive-request.usecase'
import type { GiftwrapCursorStore } from '@/core/ports/driven/giftwrap-cursor-store.port'
import type { IncomingMessageSink } from '@/core/ports/driven/incoming-message-sink.port'
import type { IncomingRecipients } from '@/core/ports/driven/incoming-recipients.port'

export function createRecoveryService(
  nostrGateway: NostrGateway,
  payment: PaymentUseCase,
  incomingSink: IncomingMessageSink,
  receiveRequest?: Pick<ReceiveRequestUseCase, 'settleByPaymentRef'>,
  recoveryStore?: RecoveryStore,
  processedStore?: ProcessedStore,
  cursorStore?: GiftwrapCursorStore,
  recipients?: IncomingRecipients,
): RecoveryUseCase {
  return new RecoveryService(
    nostrGateway,
    new AnchorStoreAdapter(),
    recoveryStore ?? new RecoveryStoreAdapter(),
    new FailedIncomingStoreAdapter(),
    new TokenReceiverAdapter(payment),
    incomingSink,
    receiveRequest,
    processedStore,
    cursorStore,
    recipients,
  )
}
