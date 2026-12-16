/**
 * [shell] Chain watch poller. Each tick looks up every live watch on the chain
 * (Esplora API), turns the observation into a stage, and pushes the client's
 * registered message for a stage not yet notified. A failed push or lookup
 * leaves the stage untouched, so the next tick retries.
 */

import { buildPushPayload, type InboxPub } from 'kkachi/protocol'
import {
  jitter,
  nextNotification,
  reminderStage,
  observeFromStatus,
  observeFromTxs,
  stageFor,
} from './core.ts'
import type { Config } from './config.ts'
import type { ChainClient } from './chain-client.ts'
import { PushGoneError, type PushSender } from './push-sender.ts'
import type { Store, StoredSub, StoredWatch } from './store.ts'

/** A watch-only subscription gets this long to register its first watch before it is dropped. */
const IDLE_SUB_GRACE_MS = 10 * 60_000

/** In-flight chain lookups per tick; keeps the load on the chain API small. */
const LOOKUP_WORKERS = 4

export type WatchPollerDeps = {
  store: Store
  chain: ChainClient
  sender: PushSender
  config: Pick<Config, 'watchPollBaseMs' | 'watchPollSpreadMs'>
  now?: () => number
  random?: () => number
  onGone?: (endpoint: string) => void
  onError?: (err: unknown) => void
}

export type WatchTickResult = {
  watches: number
  notified: number
  finished: number
}

export type WatchPoller = ReturnType<typeof createWatchPoller>

export function createWatchPoller(deps: WatchPollerDeps) {
  const {
    store,
    chain,
    sender,
    config,
    now = () => Date.now(),
    random = () => Math.random(),
    onGone,
    onError = (err) => console.error('[watch-poller]', err),
  } = deps

  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false

  async function handle(
    watch: StoredWatch,
    tip: number | undefined,
    subFor: (inbox: InboxPub) => Promise<StoredSub | undefined>,
    tally: WatchTickResult,
  ): Promise<void> {
    const sub = await subFor(watch.inboxPub)
    if (!sub) {
      // Orphan: the subscription (push endpoint) is gone, nobody to notify.
      await store.deleteWatch(watch.inboxPub, watch.kind, watch.target)
      return
    }

    let stage
    if (watch.kind === 'reminder') {
      stage = reminderStage(watch.notifyAt ?? Number.POSITIVE_INFINITY, Math.floor(now() / 1000))
    } else {
      if (tip === undefined) return
      const observation =
        watch.kind === 'funding'
          ? observeFromTxs(await chain.scripthashTxs(watch.target), tip)
          : observeFromStatus(await chain.txStatus(watch.target), tip)
      stage = stageFor(watch.kind, observation)
    }
    const note = nextNotification(watch, stage)
    if (!note) return

    if (note.message !== undefined) {
      try {
        await sender(sub.push, JSON.stringify(buildPushPayload(note.message)))
        tally.notified += 1
      } catch (err) {
        if (err instanceof PushGoneError) {
          await store.deleteSub(sub.inboxPub)
          onGone?.(err.endpoint)
        } else {
          onError(err)
        }
        return
      }
    }

    if (note.final) {
      await store.deleteWatch(watch.inboxPub, watch.kind, watch.target)
      tally.finished += 1
    } else {
      await store.setWatchStage(watch.inboxPub, watch.kind, watch.target, note.stage)
    }
  }

  async function tick(): Promise<WatchTickResult> {
    const tally: WatchTickResult = { watches: 0, notified: 0, finished: 0 }
    await store.deleteExpiredWatches(Math.floor(now() / 1000))
    await store.deleteIdleWatchOnlySubs(now() - IDLE_SUB_GRACE_MS)
    const watches = await store.listWatches()
    tally.watches = watches.length
    if (watches.length === 0) return tally

    // Reminders never touch the chain, so they still fire when the chain API is down.
    let tip: number | undefined
    if (watches.some((w) => w.kind !== 'reminder')) {
      try {
        tip = await chain.tipHeight()
      } catch (err) {
        onError(err)
      }
    }

    const subs = new Map<InboxPub, Promise<StoredSub | undefined>>()
    const subFor = (inbox: InboxPub) => {
      let found = subs.get(inbox)
      if (!found) {
        found = store.getSub(inbox)
        subs.set(inbox, found)
      }
      return found
    }

    let next = 0
    await Promise.all(
      Array.from({ length: Math.min(LOOKUP_WORKERS, watches.length) }, async () => {
        for (;;) {
          const watch = watches[next++]
          if (watch === undefined) return
          try {
            await handle(watch, tip, subFor, tally)
          } catch (err) {
            onError(err)
          }
        }
      }),
    )

    if (tally.notified > 0) console.log(`[watch-poller] pushed ${tally.notified}`)
    return tally
  }

  function schedule(): void {
    if (!running) return
    const delay = Math.max(1000, jitter(random(), config.watchPollBaseMs, config.watchPollSpreadMs))
    timer = setTimeout(() => {
      void tick()
        .catch(onError)
        .finally(schedule)
    }, delay)
  }

  return {
    tick,
    start(): void {
      if (running) return
      running = true
      schedule()
    },
    stop(): void {
      running = false
      if (timer) clearTimeout(timer)
      timer = undefined
    },
  }
}
