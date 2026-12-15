/**
 * Coco manager bootstrap.
 *
 * Mirrors coco-core's `initializeCoco`, with one deliberate difference: the melt
 * recovery pass is NOT awaited. Recovery asks the mint for the state of every
 * `executing` melt, and a mint may hold that answer until the payment resolves.
 * A swap-out pays the provider's hold invoice, which only resolves after this
 * wallet sweeps the lockup — a sweep that needs the manager. Awaiting recovery
 * would therefore deadlock the whole app on restart.
 */
import { Manager, type CocoConfig } from '@cashu/coco-core'
import { cocoLogger as logger } from './logger'

export async function initializeCocoManager(config: CocoConfig): Promise<Manager> {
  await config.repo.init()
  const coco = new Manager(
    config.repo,
    config.seedGetter,
    config.logger,
    config.webSocketFactory,
    config.plugins,
    config.watchers,
    config.processors,
    config.subscriptions,
    config.outputDataCreator,
  )
  await coco.initPlugins()
  await coco.reconcileLegacyMintQuotes()
  const { watchers, processors } = config
  if (!watchers?.mintOperationWatcher?.disabled) {
    await coco.enableMintOperationWatcher(watchers?.mintOperationWatcher)
  }
  if (!watchers?.proofStateWatcher?.disabled) {
    await coco.enableProofStateWatcher(watchers?.proofStateWatcher)
  }
  if (!watchers?.meltQuoteWatcher?.disabled) {
    await coco.enableMeltQuoteWatcher(watchers?.meltQuoteWatcher)
  }
  if (!processors?.mintOperationProcessor?.disabled) {
    await coco.enableMintOperationProcessor(processors?.mintOperationProcessor)
  }
  if (!processors?.meltSettlementProcessor?.disabled) {
    await coco.enableMeltSettlementProcessor(processors?.meltSettlementProcessor)
  }
  await coco.ops.send.recovery.run()
  void coco.ops.melt.recovery.run().catch((error: unknown) => {
    logger.warn('Melt recovery failed', error)
  })
  await coco.recoverPendingPaymentRequestReceiveAttempts()
  await coco.recoverPendingMintOperations()
  return coco
}
