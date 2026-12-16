/**
 * Keeps the push server watching an on-chain swap while the app may be closed:
 * the provider's funding output while the swap waits for it, then the payout
 * transaction once it is broadcast. The server pushes an opaque per-stage
 * message; the service worker turns it into the title registered here.
 *
 * Off unless the user turned swap notifications on. Registration is idempotent
 * server-side, so replays after a restart are harmless; the in-memory sets only
 * avoid repeating requests within a session.
 */

import { useAppStore } from '@/store'
import type { EventBus } from '@/core/events/event-bus'
import type { SwapOutUseCase, SwapOutView } from '@/core/ports/driving/swap-out.usecase'
import type { ChainWatchSpec, WebPushAdapter } from '@/adapters/runtime/web-push.adapter'
import { WATCH_TAG } from '@/adapters/runtime/web-push.adapter'

const MAX_WATCH_SEC = 7 * 24 * 3600
const DEADLINE_MARGIN_SEC = 3600
const PAYOUT_WATCH_SEC = 48 * 3600

export const SWAP_PUSH_LABELS = {
  fundingPending: 'ZAPPI_SWAP_FUNDING_PENDING',
  fundingConfirmed: 'ZAPPI_SWAP_FUNDING_CONFIRMED',
  payoutConfirmed: 'ZAPPI_SWAP_PAYOUT_CONFIRMED',
} as const

type SwapPushTitleKey = 'push.swapFundingSeen' | 'push.swapFundingConfirmed' | 'push.swapPayoutConfirmed'

export interface SwapPushDeps {
  eventBus: Pick<EventBus, 'on'>
  swapOut: Pick<SwapOutUseCase, 'listActive'>
  push: Pick<WebPushAdapter, 'watchChain' | 'unwatchChain'>
  isEnabled: () => boolean
  /** Called whenever the setting may have changed; returns an unsubscribe. */
  onEnabledChange: (listener: () => void) => () => void
  /** Titles are rendered in the current language when the watch is registered. */
  t: (key: SwapPushTitleKey) => string
  now?: () => number
}

const FINAL_STAGES = new Set<SwapOutView['stage']>(['completed', 'refunded', 'aborted'])

export function connectSwapPush(deps: SwapPushDeps): () => void {
  const { eventBus, swapOut, push, isEnabled, onEnabledChange, t, now = () => Date.now() } = deps
  const watching = new Set<string>()
  const finished = new Set<string>()
  const swept = new Set<string>()

  const key = (kind: string, target: string) => `${kind}:${target}`

  async function ensure(spec: ChainWatchSpec): Promise<void> {
    const id = key(spec.kind, spec.target)
    if (watching.has(id)) return
    watching.add(id)
    // A refused registration (offline, no permission yet) retries on the next update.
    if (!(await push.watchChain(spec))) watching.delete(id)
  }

  async function release(kind: 'funding' | 'payout', target: string): Promise<void> {
    watching.delete(key(kind, target))
    await push.unwatchChain(kind, target)
  }

  async function apply(view: SwapOutView): Promise<void> {
    if (!isEnabled()) return
    const nowSec = Math.floor(now() / 1000)

    if (FINAL_STAGES.has(view.stage)) {
      if (finished.has(view.id)) return
      finished.add(view.id)
      if (view.fundingTarget) await release('funding', view.fundingTarget)
      if (view.payoutTxId) await release('payout', view.payoutTxId)
      return
    }

    if (view.stage === 'sweeping') {
      // After a restart nothing is remembered, so drop the funding watch once per swap regardless.
      if (view.fundingTarget && !swept.has(view.id)) {
        swept.add(view.id)
        await release('funding', view.fundingTarget)
      }
      if (view.payoutTxId) {
        await ensure({
          kind: 'payout',
          target: view.payoutTxId,
          expiresAt: nowSec + PAYOUT_WATCH_SEC,
          stages: {
            confirmed: { label: SWAP_PUSH_LABELS.payoutConfirmed, title: t('push.swapPayoutConfirmed'), tag: WATCH_TAG },
          },
        })
      }
      return
    }

    if ((view.stage === 'paying' || view.stage === 'funded') && view.fundingTarget) {
      const deadlineSec = Math.floor(view.deadline.estimatedAt / 1000) + DEADLINE_MARGIN_SEC
      const expiresAt = Math.min(deadlineSec, nowSec + MAX_WATCH_SEC)
      if (expiresAt <= nowSec) return
      await ensure({
        kind: 'funding',
        target: view.fundingTarget,
        expiresAt,
        stages: {
          pending: { label: SWAP_PUSH_LABELS.fundingPending, title: t('push.swapFundingSeen'), tag: WATCH_TAG },
          confirmed: { label: SWAP_PUSH_LABELS.fundingConfirmed, title: t('push.swapFundingConfirmed'), tag: WATCH_TAG },
        },
      })
    }
  }

  const safely = (view: SwapOutView) => {
    void apply(view).catch((error) => console.warn('[swap-push] failed:', error))
  }

  const offEvent = eventBus.on('swap-out:updated', (event) => safely(event.payload))

  // Switching the setting on picks up swaps that are already in flight.
  const offSetting = onEnabledChange(() => {
    if (!isEnabled()) return
    void swapOut
      .listActive()
      .then((views) => views.forEach(safely))
      .catch((error) => console.warn('[swap-push] could not list swaps:', error))
  })

  return () => {
    offEvent()
    offSetting()
  }
}

/** The wallet setting gate: push notifications and swap alerts must both be on. */
export function swapPushSettings(): Pick<SwapPushDeps, 'isEnabled' | 'onEnabledChange'> {
  const isEnabled = () => {
    const settings = useAppStore.getState().settings
    return Boolean(settings.pushNotificationsEnabled && settings.swapPushEnabled)
  }
  return {
    isEnabled,
    onEnabledChange: (listener) => {
      let previous = isEnabled()
      return useAppStore.subscribe(() => {
        const next = isEnabled()
        if (next === previous) return
        previous = next
        listener()
      })
    },
  }
}
