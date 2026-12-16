/**
 * Keeps the push server informed about an on-chain swap while the app may be
 * closed. Three levels, chosen by the user:
 *
 * - off:      nothing leaves the device.
 * - reminder: the server gets two opaque due times (shortly after the swap
 *             starts, and ahead of its deadline) and no chain data.
 * - chain:    reminders plus the provider's funding output, then the payout
 *             transaction, so the server can push when they are seen/confirmed.
 *
 * Every watch is owned by its own throwaway key (see the push adapter). The
 * server pushes an opaque per-stage message; the service worker turns it into
 * the title registered here. Registration is idempotent server-side, so replays
 * after a restart are harmless; the in-memory sets only avoid repeating
 * requests within a session.
 */

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { useAppStore } from '@/store'
import type { EventBus } from '@/core/events/event-bus'
import type { SwapOutUseCase, SwapOutView } from '@/core/ports/driving/swap-out.usecase'
import type { ChainWatchSpec, WebPushAdapter } from '@/adapters/runtime/web-push.adapter'
import { WATCH_TAG } from '@/adapters/runtime/web-push.adapter'
import type { SwapPushMode } from '@/core/types/wallet'

const MAX_WATCH_SEC = 7 * 24 * 3600
const DEADLINE_MARGIN_SEC = 3600
const PAYOUT_WATCH_SEC = 48 * 3600
/** First reminder: a while after the swap starts, when the provider should have funded it. */
const START_REMINDER_SEC = 15 * 60
/** Second reminder: early enough to still act before the swap's deadline. */
const DEADLINE_REMINDER_LEAD_SEC = 2 * 3600
/** A reminder's watch outlives its due time a little so a late poll still fires it. */
const REMINDER_GRACE_SEC = 3600
/** Ignore reminders that would be due almost immediately. */
const MIN_LEAD_SEC = 60

export const SWAP_PUSH_LABELS = {
  fundingPending: 'ZAPPI_SWAP_FUNDING_PENDING',
  fundingConfirmed: 'ZAPPI_SWAP_FUNDING_CONFIRMED',
  payoutConfirmed: 'ZAPPI_SWAP_PAYOUT_CONFIRMED',
  reminderStart: 'ZAPPI_SWAP_REMINDER_START',
  reminderDeadline: 'ZAPPI_SWAP_REMINDER_DEADLINE',
} as const

type SwapPushTitleKey =
  | 'push.swapFundingSeen'
  | 'push.swapFundingConfirmed'
  | 'push.swapPayoutConfirmed'
  | 'push.swapReminderStart'
  | 'push.swapReminderDeadline'

export interface SwapPushDeps {
  eventBus: Pick<EventBus, 'on'>
  swapOut: Pick<SwapOutUseCase, 'listActive'>
  push: Pick<WebPushAdapter, 'watchChain' | 'unwatchChain'>
  mode: () => SwapPushMode
  /** Called whenever the setting may have changed; returns an unsubscribe. */
  onModeChange: (listener: () => void) => () => void
  /** Titles are rendered in the current language when the watch is registered. */
  t: (key: SwapPushTitleKey) => string
  now?: () => number
}

type WatchKind = ChainWatchSpec['kind']
type Held = { kind: WatchKind; target: string }

const FINAL_STAGES = new Set<SwapOutView['stage']>(['completed', 'refunded', 'aborted'])

/** Reminders carry no chain data: the target is just a nonce unique to the swap and purpose. */
function reminderTarget(swapId: string, purpose: 'start' | 'deadline'): string {
  return bytesToHex(sha256(utf8ToBytes(`zappi-swap-reminder:${swapId}:${purpose}`)))
}

export function connectSwapPush(deps: SwapPushDeps): () => void {
  const { eventBus, swapOut, push, mode, onModeChange, t, now = () => Date.now() } = deps
  const watching = new Map<string, Held>()
  const finished = new Set<string>()
  const swept = new Set<string>()

  const key = (kind: string, target: string) => `${kind}:${target}`

  async function ensure(spec: ChainWatchSpec): Promise<void> {
    const id = key(spec.kind, spec.target)
    if (watching.has(id)) return
    watching.set(id, { kind: spec.kind, target: spec.target })
    // A refused registration (offline, no permission yet) retries on the next update.
    if (!(await push.watchChain(spec))) watching.delete(id)
  }

  async function release(kind: WatchKind, target: string): Promise<void> {
    watching.delete(key(kind, target))
    await push.unwatchChain(kind, target)
  }

  async function releaseReminders(id: string): Promise<void> {
    await release('reminder', reminderTarget(id, 'start'))
    await release('reminder', reminderTarget(id, 'deadline'))
  }

  async function remind(view: SwapOutView, nowSec: number): Promise<void> {
    const specs: Array<{ purpose: 'start' | 'deadline'; notifyAt: number; label: string; title: string }> = [
      {
        purpose: 'start',
        notifyAt: Math.floor((view.dispatchedAt ?? view.createdAt) / 1000) + START_REMINDER_SEC,
        label: SWAP_PUSH_LABELS.reminderStart,
        title: t('push.swapReminderStart'),
      },
      {
        purpose: 'deadline',
        notifyAt: Math.floor(view.deadline.estimatedAt / 1000) - DEADLINE_REMINDER_LEAD_SEC,
        label: SWAP_PUSH_LABELS.reminderDeadline,
        title: t('push.swapReminderDeadline'),
      },
    ]
    for (const spec of specs) {
      const expiresAt = spec.notifyAt + REMINDER_GRACE_SEC
      if (spec.notifyAt < nowSec + MIN_LEAD_SEC || expiresAt > nowSec + MAX_WATCH_SEC) continue
      await ensure({
        kind: 'reminder',
        target: reminderTarget(view.id, spec.purpose),
        expiresAt,
        notifyAt: spec.notifyAt,
        stages: { due: { label: spec.label, title: spec.title, tag: WATCH_TAG } },
      })
    }
  }

  async function apply(view: SwapOutView): Promise<void> {
    const level = mode()
    if (level === 'off') return
    const nowSec = Math.floor(now() / 1000)

    if (FINAL_STAGES.has(view.stage)) {
      if (finished.has(view.id)) return
      finished.add(view.id)
      await releaseReminders(view.id)
      if (view.fundingTarget) await release('funding', view.fundingTarget)
      if (view.payoutTxId) await release('payout', view.payoutTxId)
      return
    }

    if (view.stage === 'sweeping') {
      // After a restart nothing is remembered, so drop these once per swap regardless.
      if (!swept.has(view.id)) {
        swept.add(view.id)
        await releaseReminders(view.id)
        if (view.fundingTarget) await release('funding', view.fundingTarget)
      }
      if (level === 'chain' && view.payoutTxId) {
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

    if (view.stage !== 'paying' && view.stage !== 'funded') return
    await remind(view, nowSec)

    if (level === 'chain' && view.fundingTarget) {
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

  let previous = mode()
  const offSetting = onModeChange(() => {
    const before = previous
    const level = mode()
    previous = level
    // Turning the setting down takes back what the server was told, now rather than at expiry.
    if (level === 'off' || (before === 'chain' && level === 'reminder')) {
      for (const held of [...watching.values()]) {
        if (level === 'off' || held.kind !== 'reminder') void release(held.kind, held.target)
      }
    }
    if (level === 'off') return
    // Switching up picks up swaps that are already in flight.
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

/** The wallet setting gate: swap alerts need push notifications on as well. */
export function swapPushSettings(): Pick<SwapPushDeps, 'mode' | 'onModeChange'> {
  const mode = (): SwapPushMode => {
    const settings = useAppStore.getState().settings
    return settings.pushNotificationsEnabled ? (settings.swapPushMode ?? 'off') : 'off'
  }
  return {
    mode,
    onModeChange: (listener) => {
      let previous = mode()
      return useAppStore.subscribe(() => {
        const next = mode()
        if (next === previous) return
        previous = next
        listener()
      })
    },
  }
}
