/**
 * The part of the service worker that reads a push's text. Built on its own into `push-content.js` and
 * loaded beside `push-sw.js`, which calls it when a push carries sealed content. It must never take the
 * page's code with it, so it imports only the sealing module and the shared database names.
 *
 * A push it cannot read gives null, and the caller shows the fixed line: a notification is always shown.
 */

import { openPushContent } from '@/adapters/nostr/internal/push-content'
import {
  PUSH_CONFIG_STORE,
  PUSH_FRIENDS_KEY,
  PUSH_NOTIFY_KEY,
  PUSH_SEEN_KEY,
  PUSH_UNIT_KEY,
  openPushDb,
  type PushUnit,
} from '@/adapters/runtime/push-db'

/** How many shown ids are kept, and for how long: a push older than a day is refused anyway. */
const SEEN_MAX = 100
const SEEN_MAX_AGE_MS = 24 * 60 * 60 * 1000

export interface PushSnapshot {
  /** Notify secret keys, newest first. */
  secrets: string[]
  friends: { pub: string; name: string | null }[]
  /** [id, shownAt] of pushes already shown. */
  seen: [string, number][]
  /** How the user writes amounts; `bip177` (₿1,000) when the page kept nothing. */
  unit?: PushUnit
}

export interface ShownPush {
  title: string
  tag: string
  id: string
}

type Language = 'ko' | 'en' | 'ja' | 'es' | 'id'

const MESSAGES: Record<Language, { fixed: string; named: (name: string, amount: string) => string; anonymous: (amount: string) => string }> = {
  ko: { fixed: '입금이 도착했어요', named: (n, a) => `${n} · ${a} 입금`, anonymous: (a) => `${a} 입금` },
  en: { fixed: 'Payment received', named: (n, a) => `${n} · ${a} received`, anonymous: (a) => `${a} received` },
  ja: { fixed: '入金がありました', named: (n, a) => `${n} · ${a} 入金`, anonymous: (a) => `${a} 入金` },
  es: { fixed: 'Pago recibido', named: (n, a) => `${n} · ${a} recibidos`, anonymous: (a) => `${a} recibidos` },
  id: { fixed: 'Pembayaran diterima', named: (n, a) => `${n} · ${a} diterima`, anonymous: (a) => `${a} diterima` },
}

const languageOf = (tag: string): Language => {
  const base = tag.toLowerCase().split('-')[0]
  return base === 'ko' || base === 'ja' || base === 'es' || base === 'id' ? base : 'en'
}

/** The line shown when the text cannot be read. */
export function genericTitle(language: string): string {
  return MESSAGES[languageOf(language)].fixed
}

/** The amount the way the app writes it: ₿1,000, or 1,000 sats when the user chose sats. */
function amountText(sats: number, unit: PushUnit, language: string): string {
  const n = sats.toLocaleString(language)
  return unit === 'sats' ? `${n} ${sats === 1 ? 'sat' : 'sats'}` : `₿${n}`
}

/** What to show for a blob, or null when it cannot be vouched for or was shown already. Pure: `readPush` adds the database. */
export function describePush(blob: string, snapshot: PushSnapshot, now: number, language: string): ShownPush | null {
  const pubs = snapshot.friends.map((f) => f.pub)
  for (const secret of snapshot.secrets) {
    const opened = openPushContent(secret, pubs, blob, now)
    if (!opened) continue
    if (snapshot.seen.some(([id]) => id === opened.id)) return null
    const name = snapshot.friends.find((f) => f.pub === opened.from)?.name ?? null
    const text = MESSAGES[languageOf(language)]
    const amount = amountText(opened.content.sats, snapshot.unit ?? 'bip177', language)
    return { title: name ? text.named(name, amount) : text.anonymous(amount), tag: `zappi-payment-${opened.id}`, id: opened.id }
  }
  return null
}

const nextSeen = (seen: PushSnapshot['seen'], id: string, now: number): PushSnapshot['seen'] =>
  [...seen.filter(([, at]) => at > now - SEEN_MAX_AGE_MS), [id, now] as [string, number]].slice(-SEEN_MAX)

async function load(db: IDBDatabase): Promise<PushSnapshot | null> {
  return new Promise((resolve) => {
    const store = db.transaction(PUSH_CONFIG_STORE, 'readonly').objectStore(PUSH_CONFIG_STORE)
    const get = (key: string) =>
      new Promise<Record<string, unknown> | undefined>((done) => {
        const request = store.get(key)
        request.onsuccess = () => done(request.result as Record<string, unknown> | undefined)
        request.onerror = () => done(undefined)
      })
    void Promise.all([get(PUSH_NOTIFY_KEY), get(PUSH_FRIENDS_KEY), get(PUSH_SEEN_KEY), get(PUSH_UNIT_KEY)]).then(([notify, friends, seen, unit]) => {
      const secrets = Array.isArray(notify?.secrets) ? (notify.secrets as unknown[]).filter((s): s is string => typeof s === 'string') : []
      if (secrets.length === 0) return resolve(null)
      const list = Array.isArray(friends?.friends)
        ? (friends.friends as { pub?: unknown; name?: unknown }[]).flatMap((f) =>
            typeof f?.pub === 'string' ? [{ pub: f.pub, name: typeof f.name === 'string' ? f.name : null }] : [],
          )
        : []
      const ids = Array.isArray(seen?.ids)
        ? (seen.ids as unknown[]).flatMap((e) => (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'number' ? [[e[0], e[1]] as [string, number]] : []))
        : []
      resolve({ secrets, friends: list, seen: ids, unit: unit?.unit === 'sats' ? 'sats' : 'bip177' })
    })
  })
}

/** The text of a push, or null for any reason it cannot be shown: no keys, not a friend, a replay, no database. */
export async function readPush(blob: string, language: string): Promise<ShownPush | null> {
  if (typeof indexedDB === 'undefined') return null
  const db = await openPushDb()
  try {
    const snapshot = await load(db)
    if (!snapshot) return null
    const now = Date.now()
    const shown = describePush(blob, snapshot, now, language)
    if (!shown) return null
    // Marked before it is shown: a replay of this blob must not show a second time.
    await new Promise<void>((resolve) => {
      const tx = db.transaction(PUSH_CONFIG_STORE, 'readwrite')
      tx.objectStore(PUSH_CONFIG_STORE).put({ key: PUSH_SEEN_KEY, ids: nextSeen(snapshot.seen, shown.id, now) })
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    })
    return shown
  } finally {
    db.close()
  }
}
