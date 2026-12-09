/**
 * Transfer SDK Bridge
 *
 * Wires Coco SDK push events to TransferLifecycleService state transitions,
 * replacing TLS's periodic polling with push to eliminate network calls.
 *
 * - melt-quote:updated  → bolt11 send transfer  → settled (only on state PAID)
 * - melt-op:finalized   → bolt11 send transfer  → settled (double-net with paid — idempotent)
 * - melt-op:rolled-back → bolt11 send transfer  → failed  (without this bridge, a
 *                         live-session melt failure never reaches the UI and stays
 *                         latent until the next unlock)
 * - send:finalized      → ecash send transfer   → settled
 * - send:rolled-back    → ecash send transfer   → reclaimed (an active send that
 *                         rolled back is a reclaim, never a failure)
 * - mint-op:finalized   → bolt11/ecash receive  → settled
 *
 * Fallback: default is a 120s stuck-sweep (local first, remote check only for
 * stuck); with ks.tls-sweep ON, the old path does a 30s blanket poll.
 */

import { isSwapQuote } from '@/modules/cashu'
import type { CashuRuntimeManager } from '@/modules/cashu/cashu-runtime'
import type { TransferLifecycleService } from '@/core/services/transfer-lifecycle.service'
import { incrementNetCounter } from '@/adapters/telemetry/net-counters'

const LOG_PREFIX = '[TransferSdkBridge]'
const COCO_PUSH_RECEIVED = 'coco_push_received'

let unsubscribers: (() => void)[] = []

export function connectTransferSdkBridge(
  manager: CashuRuntimeManager,
  transferLifecycle: TransferLifecycleService,
): () => void {
  disconnectTransferSdkBridge()

  const log = (msg: string) => console.log(`${LOG_PREFIX} ${msg}`)

  const logResolution = (event: string, ref: string, resolved: boolean) => {
    if (resolved) {
      log(`${event}: ${ref} → transfer settled`)
    }
  }

  // Note: manager.on events don't distinguish transport — they fire for WSS push
  // or Coco's internal polling (20s/5s) alike. 'coco_push_received' indicates the
  // Coco event pipeline is alive, not proof of WSS alone.
  // melt-quote:updated can fire on remote quote changes, and an ordinary send can
  // finalize the melt op without the quote ever being observed as PAID. Both
  // events share one dedupe set so settlement and the push counter happen once.
  const countedMeltKeys = new Set<string>()
  const settledMeltKeys = new Set<string>()
  const meltPaidKey = (mintUrl: string, quoteId: string) => `${mintUrl}\u0000${quoteId}`
  const handleMeltPaid = async (mintUrl: string, quoteId: string, source: string) => {
    const key = meltPaidKey(mintUrl, quoteId)
    if (settledMeltKeys.has(key)) return
    // Count at most once, but only mark settled after a transfer actually matched;
    // a no-match leaves the key open so the sibling event can still settle it.
    if (!countedMeltKeys.has(key)) {
      countedMeltKeys.add(key)
      incrementNetCounter(COCO_PUSH_RECEIVED)
    }
    try {
      const resolved = await transferLifecycle.resolveByOperationRef(quoteId, 'settled')
      if (resolved) settledMeltKeys.add(key)
      logResolution(source, quoteId, resolved)
    } catch (err) {
      console.error(`${LOG_PREFIX} ${source} error:`, err)
    }
  }

  const unsubMeltPaid = manager.on('melt-quote:updated', async ({ mintUrl, quoteId, quote }) => {
    if (quote.state !== 'PAID') return
    await handleMeltPaid(mintUrl, quoteId, 'melt-quote:paid')
  })

  // Double-net for when the paid quote update never arrives (resolve + counter
  // are idempotent through the shared key).
  const unsubMeltOpFinalized = manager.on('melt-op:finalized', async ({ mintUrl, operation }) => {
    const quoteId = operation.quoteId
    if (!quoteId) return
    await handleMeltPaid(mintUrl, quoteId, 'melt-op:finalized')
  })

  // Melt failure (rollback) — the only push path that gets failures to the UI in a live session.
  const unsubMeltOpRolledBack = manager.on('melt-op:rolled-back', async ({ operationId }) => {
    incrementNetCounter(COCO_PUSH_RECEIVED)
    try {
      const resolved = await transferLifecycle.resolveByOperationRef(operationId, 'failed')
      logResolution('melt-op:rolled-back', operationId, resolved)
    } catch (err) {
      console.error(`${LOG_PREFIX} melt-op:rolled-back error:`, err)
    }
  })

  // Ecash send finalized (recipient received the token).
  const unsubSendFinalized = manager.on('send:finalized', async ({ operationId }) => {
    incrementNetCounter(COCO_PUSH_RECEIVED)
    try {
      const resolved = await transferLifecycle.resolveByOperationRef(operationId, 'settled')
      logResolution('send:finalized', operationId, resolved)
    } catch (err) {
      console.error(`${LOG_PREFIX} send:finalized error:`, err)
    }
  })

  // Ecash send reclaimed (proof reclaim). A rolled-back ACTIVE send is always a
  // reclaim, not a failure — so map to reclaimed, not 'failed'. (Unlike bolt11's
  // melt-op:rolled-back, which is a genuine failure with no reclaim button.)
  // Runs AFTER send-token-observer's markSendReclaimed (registered first at
  // bootstrap-lifecycle; coco awaits handlers sequentially) — order-dependent.
  const unsubSendRolledBack = manager.on('send:rolled-back', async ({ operationId }) => {
    incrementNetCounter(COCO_PUSH_RECEIVED)
    try {
      const resolved = await transferLifecycle.resolveReclaimByOperationRef(operationId)
      logResolution('send:rolled-back', operationId, resolved)
    } catch (err) {
      console.error(`${LOG_PREFIX} send:rolled-back error:`, err)
    }
  })

  const unsubMintOpFinalized = manager.on('mint-op:finalized', async ({ operation }) => {
    // A swap's internal finalization isn't a user transfer — only count what passes the filter.
    if (!operation.quoteId || isSwapQuote(operation.quoteId)) return
    // An onchain deposit is not a transfer: no push count, no transfer resolution.
    if (operation.method === 'onchain') return
    incrementNetCounter(COCO_PUSH_RECEIVED)
    try {
      const resolved = await transferLifecycle.resolveByOperationRef(operation.quoteId, 'settled')
      logResolution('mint-op:finalized', operation.quoteId, resolved)
    } catch (err) {
      console.error(`${LOG_PREFIX} mint-op:finalized error:`, err)
    }
  })

  unsubscribers = [
    unsubMeltPaid,
    unsubMeltOpFinalized,
    unsubMeltOpRolledBack,
    unsubSendFinalized,
    unsubSendRolledBack,
    unsubMintOpFinalized,
  ]
  log('Connected (melt-quote:updated, melt-op:finalized, melt-op:rolled-back, send:finalized, send:rolled-back, mint-op:finalized)')

  return disconnectTransferSdkBridge
}

export function disconnectTransferSdkBridge(): void {
  for (const unsub of unsubscribers) {
    unsub()
  }
  unsubscribers = []
}
