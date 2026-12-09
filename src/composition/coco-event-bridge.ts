/**
 * Coco → EventBus 브릿지
 *
 * Coco Manager의 SDK 이벤트를 도메인 EventBus 이벤트로 변환.
 * 이벤트 emit만 수행. store 변경, i18n, service 호출 일체 금지.
 * store 변경은 event-store-bridge가 담당.
 */

import type { CashuRuntimeManager } from '@/modules/cashu/cashu-runtime'
import type { EventBus } from '@/core/events/event-bus'
import { isSwapQuote } from '@/modules/cashu'

/** Flatten an SDK Amount at the boundary; EventBus payloads stay plain numbers. */
function toSafeNumber(amount: { toNumber(): number }): number {
  const value = amount.toNumber()
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Amount ${value} exceeds the safe integer range`)
  }
  return value
}

export function connectCocoEventBridge(
  manager: CashuRuntimeManager,
  eventBus: EventBus,
): () => void {
  const unsubscribers: (() => void)[] = []

  const emitBalanceChanged = () => {
    eventBus.emit({
      type: 'balance:changed',
      payload: { moduleId: 'cashu', accountId: '' },
    })
  }

  // Proof 변경 → balance:changed
  // proofs:released is the corrective event after a fee-estimation/rollback
  // lock window — without it a refresh that lands mid-lock persists a dipped
  // balance until some unrelated trigger, which users see as "잔액이 사라졌다".
  for (const event of ['proofs:saved', 'proofs:state-changed', 'proofs:deleted', 'proofs:wiped', 'proofs:released'] as const) {
    unsubscribers.push(manager.on(event, emitBalanceChanged))
  }

  // Mint operation 완료 → balance:changed + mint-quote:settled
  unsubscribers.push(manager.on('mint-op:finalized', (event) => {
    emitBalanceChanged()

    const { operation, mintUrl } = event
    if (operation.state !== 'finalized') return

    eventBus.emit({
      type: 'receive:settled',
      payload: {
        requestId: operation.quoteId,
        amount: toSafeNumber(operation.amount),
        accountId: mintUrl,
        method: 'bolt11',
        isSwapStep: isSwapQuote(operation.quoteId),
      },
    })
  }))

  // Melt quote 결제 완료 → balance:changed
  // SDK 2.0 replaces the one-shot 'melt-quote:paid' with 'melt-quote:updated'
  // (fires on remote quote changes). Emit only on the paid transition, and only
  // once per mint+quote, to keep the old one-shot melt-quote:paid behaviour.
  const paidMeltKeys = new Set<string>()
  unsubscribers.push(manager.on('melt-quote:updated', ({ mintUrl, quoteId, quote }) => {
    if (quote.state !== 'PAID') return
    const key = `${mintUrl}\u0000${quoteId}`
    if (paidMeltKeys.has(key)) return
    paidMeltKeys.add(key)
    // Covered by proofs:state-changed for immediate sends; kept for recovery paths.
    emitBalanceChanged()
  }))

  // 초기 balance 트리거
  emitBalanceChanged()

  return () => {
    for (const unsub of unsubscribers) {
      unsub()
    }
  }
}
