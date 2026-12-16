/**
 * [shell] Persistence port (contract). Operators pick an adapter via
 * DATABASE_URL: in-memory (default), SQLite (`sqlite:./kkachi.db` or a path),
 * or Postgres (`postgres://...`). All adapters satisfy the same Store contract.
 *
 * Stored data is blind: opaque inboxPub only, never npub, never IP.
 */

import type {
  Filter,
  InboxPub,
  PushMaterial,
  PushMessage,
  WatchKind,
  WatchMessages,
  WatchStage,
} from 'kkachi/protocol'

export type StoredSub = {
  inboxPub: InboxPub
  filter: Filter
  push: PushMaterial
  /** Inbox relays to watch for this subscriber (NIP-17 kind:10050). */
  relays?: string[]
  /** Client-registered push message; forwarded verbatim on match. */
  message?: PushMessage
  /** Owns only watches/reminders; the relay poller skips it. */
  watchOnly?: boolean
  createdAt: number
}

/** A one-shot chain watch owned by an inbox; removed after its final stage or expiry. */
export type StoredWatch = {
  inboxPub: InboxPub
  kind: WatchKind
  /** 64-hex script hash (`funding`) or txid (`payout`). */
  target: string
  /** Unix seconds. */
  expiresAt: number
  /** Reminders: unix seconds the push is due. */
  notifyAt?: number
  /** Opaque per-stage push messages, forwarded verbatim. */
  messages: WatchMessages
  /** Last stage already pushed; a stage is never notified twice. */
  lastStage?: WatchStage
  createdAt: number
}

export interface Store {
  upsertSub(sub: StoredSub): Promise<void>
  getSub(inboxPub: InboxPub): Promise<StoredSub | undefined>
  deleteSub(inboxPub: InboxPub): Promise<boolean>
  listSubs(): Promise<StoredSub[]>
  countSubs(): Promise<number>
  /**
   * Insert or update a watch. Updates expiry and messages but keeps `lastStage`
   * so a client retry cannot re-trigger a stage that was already pushed.
   */
  upsertWatch(watch: StoredWatch): Promise<void>
  getWatch(inboxPub: InboxPub, kind: WatchKind, target: string): Promise<StoredWatch | undefined>
  deleteWatch(inboxPub: InboxPub, kind: WatchKind, target: string): Promise<boolean>
  /** One inbox's watches, or every watch when `inboxPub` is omitted. */
  listWatches(inboxPub?: InboxPub): Promise<StoredWatch[]>
  countWatches(inboxPub?: InboxPub): Promise<number>
  setWatchStage(
    inboxPub: InboxPub,
    kind: WatchKind,
    target: string,
    stage: WatchStage,
  ): Promise<void>
  /**
   * Delete watch-only subscriptions created before `before` (ms) that hold no
   * watches; returns how many. The age check leaves room between registering the
   * subscription and its first watch.
   */
  deleteIdleWatchOnlySubs(before: number): Promise<number>
  /** Delete watches whose expiry is before `nowSec`; returns how many. */
  deleteExpiredWatches(nowSec: number): Promise<number>
  /** Subset of `ids` not yet recorded as seen. */
  filterUnseen(ids: string[]): Promise<Set<string>>
  /**
   * Record seen event ids with the *server observation time* (not the event's
   * forged/randomized created_at), so a hostile relay cannot defeat retention.
   */
  markSeen(entries: Array<{ id: string; seenAt: number }>): Promise<void>
  /** Drop seen ids observed before `before` (window retention, server time). */
  pruneSeen(before: number): Promise<void>
  close(): Promise<void>
}

export function createMemoryStore(): Store {
  const subs = new Map<InboxPub, StoredSub>()
  const seen = new Map<string, number>()
  const watches = new Map<string, StoredWatch>()
  const wkey = (inboxPub: InboxPub, kind: WatchKind, target: string) =>
    `${inboxPub}:${kind}:${target}`
  return {
    async upsertSub(sub) {
      subs.set(sub.inboxPub, sub)
    },
    async getSub(inboxPub) {
      return subs.get(inboxPub)
    },
    async deleteSub(inboxPub) {
      for (const [key, w] of watches) if (w.inboxPub === inboxPub) watches.delete(key)
      return subs.delete(inboxPub)
    },
    async upsertWatch(watch) {
      const key = wkey(watch.inboxPub, watch.kind, watch.target)
      const existing = watches.get(key)
      watches.set(key, {
        ...watch,
        createdAt: existing?.createdAt ?? watch.createdAt,
        ...(existing?.lastStage ? { lastStage: existing.lastStage } : {}),
      })
    },
    async getWatch(inboxPub, kind, target) {
      const w = watches.get(wkey(inboxPub, kind, target))
      return w ? { ...w } : undefined
    },
    async deleteWatch(inboxPub, kind, target) {
      return watches.delete(wkey(inboxPub, kind, target))
    },
    async listWatches(inboxPub) {
      return [...watches.values()]
        .filter((w) => inboxPub === undefined || w.inboxPub === inboxPub)
        .map((w) => ({ ...w }))
    },
    async countWatches(inboxPub) {
      let n = 0
      for (const w of watches.values()) if (inboxPub === undefined || w.inboxPub === inboxPub) n += 1
      return n
    },
    async setWatchStage(inboxPub, kind, target, stage) {
      const key = wkey(inboxPub, kind, target)
      const w = watches.get(key)
      if (w) watches.set(key, { ...w, lastStage: stage })
    },
    async deleteIdleWatchOnlySubs(before) {
      let n = 0
      for (const [inbox, sub] of subs) {
        if (!sub.watchOnly || sub.createdAt >= before) continue
        let holds = false
        for (const w of watches.values()) if (w.inboxPub === inbox) holds = true
        if (!holds) {
          subs.delete(inbox)
          n += 1
        }
      }
      return n
    },
    async deleteExpiredWatches(nowSec) {
      let n = 0
      for (const [key, w] of watches) {
        if (w.expiresAt < nowSec) {
          watches.delete(key)
          n += 1
        }
      }
      return n
    },
    async listSubs() {
      return [...subs.values()]
    },
    async countSubs() {
      return subs.size
    },
    async filterUnseen(ids) {
      const out = new Set<string>()
      for (const id of ids) if (!seen.has(id)) out.add(id)
      return out
    },
    async markSeen(entries) {
      for (const entry of entries) seen.set(entry.id, entry.seenAt)
    },
    async pruneSeen(before) {
      for (const [id, seenAt] of seen) if (seenAt < before) seen.delete(id)
    },
    async close() {},
  }
}

export async function createStore(databaseUrl?: string): Promise<Store> {
  if (!databaseUrl) return createMemoryStore()

  if (/^postgres(ql)?:\/\//i.test(databaseUrl)) {
    const [{ createPostgresDriver }, { createSqlStore }] = await Promise.all([
      import('./postgres-driver.ts'),
      import('./sql-store.ts'),
    ])
    return createSqlStore(createPostgresDriver(databaseUrl))
  }

  const { createSqliteDriver } = await import('./sqlite-driver.ts')
  const { createSqlStore } = await import('./sql-store.ts')
  const path = databaseUrl.startsWith('sqlite:') ? databaseUrl.slice('sqlite:'.length) : databaseUrl
  return createSqlStore(createSqliteDriver(path))
}
