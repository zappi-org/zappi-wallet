/**
 * [shell] SQL-backed Store. One implementation, two drivers (SQLite/Postgres).
 * Statements use `?` placeholders; the Postgres driver rewrites them.
 */

import type { InboxPub, WatchKind, WatchStage } from 'kkachi/protocol'
import type { Store, StoredSub, StoredWatch } from './store.ts'
import type { SqlDriver } from './sql-driver.ts'

type SubRow = {
  inbox_pub: string
  filter: string
  push: string
  relays: string | null
  message: string | null
  watch_only: number | null
  created_at: number | string
}

type WatchRow = {
  inbox_pub: string
  kind: string
  target: string
  expires_at: number | string
  notify_at: number | string | null
  messages: string
  last_stage: string | null
  created_at: number | string
}

function rowToWatch(row: WatchRow): StoredWatch {
  const watch: StoredWatch = {
    inboxPub: row.inbox_pub as InboxPub,
    kind: row.kind as WatchKind,
    target: row.target,
    expiresAt: Number(row.expires_at),
    messages: JSON.parse(row.messages),
    createdAt: Number(row.created_at),
  }
  if (row.last_stage) watch.lastStage = row.last_stage as WatchStage
  if (row.notify_at !== null && row.notify_at !== undefined) watch.notifyAt = Number(row.notify_at)
  return watch
}

function rowToSub(row: SubRow): StoredSub {
  const sub: StoredSub = {
    inboxPub: row.inbox_pub as InboxPub,
    filter: JSON.parse(row.filter),
    push: JSON.parse(row.push),
    createdAt: Number(row.created_at),
  }
  if (row.relays) sub.relays = JSON.parse(row.relays)
  if (row.message) sub.message = row.message
  if (row.watch_only) sub.watchOnly = true
  return sub
}

export async function createSqlStore(driver: SqlDriver): Promise<Store> {
  await driver.run(
    `CREATE TABLE IF NOT EXISTS subscriptions (
       inbox_pub TEXT PRIMARY KEY,
       filter TEXT NOT NULL,
       push TEXT NOT NULL,
       relays TEXT,
       message TEXT,
       created_at BIGINT NOT NULL
     )`,
  )
  await driver.run(
    `CREATE TABLE IF NOT EXISTS seen_events (
       id TEXT PRIMARY KEY,
       seen_at BIGINT NOT NULL
     )`,
  )
  await driver.run(
    `CREATE TABLE IF NOT EXISTS watches (
       inbox_pub TEXT NOT NULL,
       kind TEXT NOT NULL,
       target TEXT NOT NULL,
       expires_at BIGINT NOT NULL,
       messages TEXT NOT NULL,
       last_stage TEXT,
       created_at BIGINT NOT NULL,
       PRIMARY KEY (inbox_pub, kind, target)
     )`,
  )
  await driver.run(`CREATE INDEX IF NOT EXISTS watches_expires_at ON watches (expires_at)`)
  try {
    await driver.run(`ALTER TABLE watches ADD COLUMN notify_at BIGINT`)
  } catch {
    // fresh table, or already migrated
  }
  try {
    await driver.run(`ALTER TABLE subscriptions ADD COLUMN watch_only INTEGER`)
  } catch {
    // fresh table, or already migrated
  }
  // Best-effort migration from the earlier event-time column.
  try {
    await driver.run(`ALTER TABLE seen_events RENAME COLUMN created_at TO seen_at`)
  } catch {
    // fresh table, or already migrated
  }
  try {
    await driver.run(`ALTER TABLE subscriptions ADD COLUMN message TEXT`)
  } catch {
    // fresh table, or already migrated
  }
  await driver.run(`CREATE INDEX IF NOT EXISTS seen_events_seen_at ON seen_events (seen_at)`)

  return {
    async upsertSub(sub) {
      await driver.run(
        `INSERT INTO subscriptions (inbox_pub, filter, push, relays, message, watch_only, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (inbox_pub) DO UPDATE SET
           filter = excluded.filter,
           push = excluded.push,
           relays = excluded.relays,
           message = excluded.message,
           watch_only = excluded.watch_only,
           created_at = excluded.created_at`,
        [
          sub.inboxPub,
          JSON.stringify(sub.filter),
          JSON.stringify(sub.push),
          sub.relays ? JSON.stringify(sub.relays) : null,
          sub.message ?? null,
          sub.watchOnly ? 1 : null,
          sub.createdAt,
        ],
      )
    },

    async getSub(inboxPub) {
      const row = await driver.get<SubRow>(`SELECT * FROM subscriptions WHERE inbox_pub = ?`, [
        inboxPub,
      ])
      return row ? rowToSub(row) : undefined
    },

    async deleteSub(inboxPub) {
      const row = await driver.get<SubRow>(
        `SELECT inbox_pub FROM subscriptions WHERE inbox_pub = ?`,
        [inboxPub],
      )
      if (!row) return false
      await driver.run(`DELETE FROM watches WHERE inbox_pub = ?`, [inboxPub])
      await driver.run(`DELETE FROM subscriptions WHERE inbox_pub = ?`, [inboxPub])
      return true
    },

    async upsertWatch(watch) {
      await driver.run(
        `INSERT INTO watches (inbox_pub, kind, target, expires_at, notify_at, messages, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (inbox_pub, kind, target) DO UPDATE SET
           expires_at = excluded.expires_at,
           notify_at = excluded.notify_at,
           messages = excluded.messages`,
        [
          watch.inboxPub,
          watch.kind,
          watch.target,
          watch.expiresAt,
          watch.notifyAt ?? null,
          JSON.stringify(watch.messages),
          watch.createdAt,
        ],
      )
    },

    async getWatch(inboxPub, kind, target) {
      const row = await driver.get<WatchRow>(
        `SELECT * FROM watches WHERE inbox_pub = ? AND kind = ? AND target = ?`,
        [inboxPub, kind, target],
      )
      return row ? rowToWatch(row) : undefined
    },

    async deleteWatch(inboxPub, kind, target) {
      const existing = await driver.get(
        `SELECT 1 AS x FROM watches WHERE inbox_pub = ? AND kind = ? AND target = ?`,
        [inboxPub, kind, target],
      )
      if (!existing) return false
      await driver.run(`DELETE FROM watches WHERE inbox_pub = ? AND kind = ? AND target = ?`, [
        inboxPub,
        kind,
        target,
      ])
      return true
    },

    async listWatches(inboxPub) {
      const rows =
        inboxPub === undefined
          ? await driver.all<WatchRow>(`SELECT * FROM watches`)
          : await driver.all<WatchRow>(`SELECT * FROM watches WHERE inbox_pub = ?`, [inboxPub])
      return rows.map(rowToWatch)
    },

    async countWatches(inboxPub) {
      const row =
        inboxPub === undefined
          ? await driver.get<{ n: number | string }>(`SELECT COUNT(*) AS n FROM watches`)
          : await driver.get<{ n: number | string }>(
              `SELECT COUNT(*) AS n FROM watches WHERE inbox_pub = ?`,
              [inboxPub],
            )
      return row ? Number(row.n) : 0
    },

    async setWatchStage(inboxPub, kind, target, stage) {
      await driver.run(
        `UPDATE watches SET last_stage = ? WHERE inbox_pub = ? AND kind = ? AND target = ?`,
        [stage, inboxPub, kind, target],
      )
    },

    async deleteIdleWatchOnlySubs(before) {
      const row = await driver.get<{ n: number | string }>(
        `SELECT COUNT(*) AS n FROM subscriptions s
         WHERE s.watch_only = 1 AND s.created_at < ?
           AND NOT EXISTS (SELECT 1 FROM watches w WHERE w.inbox_pub = s.inbox_pub)`,
        [before],
      )
      await driver.run(
        `DELETE FROM subscriptions
         WHERE watch_only = 1 AND created_at < ?
           AND NOT EXISTS (SELECT 1 FROM watches w WHERE w.inbox_pub = subscriptions.inbox_pub)`,
        [before],
      )
      return row ? Number(row.n) : 0
    },

    async deleteExpiredWatches(nowSec) {
      const row = await driver.get<{ n: number | string }>(
        `SELECT COUNT(*) AS n FROM watches WHERE expires_at < ?`,
        [nowSec],
      )
      await driver.run(`DELETE FROM watches WHERE expires_at < ?`, [nowSec])
      return row ? Number(row.n) : 0
    },

    async listSubs() {
      const rows = await driver.all<SubRow>(`SELECT * FROM subscriptions`)
      return rows.map(rowToSub)
    },

    async countSubs() {
      const row = await driver.get<{ n: number | string }>(`SELECT COUNT(*) AS n FROM subscriptions`)
      return row ? Number(row.n) : 0
    },

    async filterUnseen(ids) {
      const out = new Set<string>()
      if (ids.length === 0) return out
      const placeholders = ids.map(() => '?').join(', ')
      const rows = await driver.all<{ id: string }>(
        `SELECT id FROM seen_events WHERE id IN (${placeholders})`,
        ids,
      )
      const found = new Set(rows.map((r) => r.id))
      for (const id of ids) if (!found.has(id)) out.add(id)
      return out
    },

    async markSeen(entries) {
      for (const entry of entries) {
        await driver.run(
          `INSERT INTO seen_events (id, seen_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING`,
          [entry.id, entry.seenAt],
        )
      }
    },

    async pruneSeen(before) {
      await driver.run(`DELETE FROM seen_events WHERE seen_at < ?`, [before])
    },

    async close() {
      await driver.close()
    },
  }
}
