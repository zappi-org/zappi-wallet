/**
 * Kkachi push handlers.
 *
 * Appended to the Workbox-generated service worker via the `workbox.importScripts`
 * option in vite.config.ts. Kept as plain JS because `public/` is copied verbatim
 * and this runs before/outside the app bundle.
 *
 * Push payload (kkachi protocol v2): `{ v: 2, m: <label-token> }`. The token is
 * an obfuscated per-wallet label (HKDF-salted hashLabel — the server and the OS
 * never see the plaintext). The wallet page persists the matching `token →
 * title` pair in IndexedDB (same origin, DB `zappi-push-labels`, store `labels`
 * — see src/adapters/runtime/web-push.adapter.ts for the writer side), so a
 * matched wake-up renders its label title (e.g. "새 알림") instead of the raw
 * message. Any other registered message is rendered verbatim — the dev tools
 * use this to observe exactly what the server forwards (obfuscated token or
 * plaintext label). Legacy payloads without a message keep the neutral hint.
 *
 * Push payload v3: `{ v: 3, c: <sealed text> }`. `push-content.js` (loaded before this file, built
 * from src/sw/push-content.ts) opens it with the notify key and the friends' names kept in the same
 * database, and gives the title "name · N sats" for a friend. Anything it cannot open or vouch for
 * (no key, not a friend, a replay, no IndexedDB, too slow) shows its fixed line instead: every push
 * must show a notification.
 *
 * - `push`: hint -> OS notification. The app replaces it with the decrypted
 *   summary using the same `tag` once unlocked.
 * - `notificationclick`: focus an open client or open a new one at `/`.
 *
 * Subscription rotation is self-healing: the client re-registers on every
 * activate() when notifications are enabled, so no `pushsubscriptionchange`
 * handler is needed here.
 */

const PUSH_DB_NAME = 'zappi-push-labels'
const PUSH_STORE_NAME = 'labels'
const PUSH_CONFIG_STORE = 'config'

// Version-free open: NO versionchange, so other live connections never block
// or abort the read (iOS). Works on any schema version of the store — the
// record is keyed by the message itself under both keyPath shapes.
function openPushDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PUSH_DB_NAME)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(PUSH_STORE_NAME)) db.createObjectStore(PUSH_STORE_NAME, { keyPath: 'token' })
      if (!db.objectStoreNames.contains(PUSH_CONFIG_STORE)) db.createObjectStore(PUSH_CONFIG_STORE, { keyPath: 'key' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** Label record for a token: `{ token, title, tag? }`, or undefined. */
async function pushLabelRecord(token) {
  try {
    const db = await openPushDb()
    return await new Promise((resolve) => {
      const get = db.transaction(PUSH_STORE_NAME, 'readonly').objectStore(PUSH_STORE_NAME).get(token)
      get.onsuccess = () => {
        const record = get.result
        resolve(record && record.token === token ? record : undefined)
      }
      get.onerror = () => resolve(undefined)
    })
  } catch {
    return undefined
  }
}

/** v2 payload → label token; malformed/legacy payloads degrade to undefined. */
async function pushMessageToken(data) {
  if (!data) return undefined
  try {
    const parsed = JSON.parse(await data.text())
    return typeof parsed.m === 'string' ? parsed.m : undefined
  } catch {
    return undefined
  }
}

const PUSH_CONTENT_TIMEOUT_MS = 1500

/** v3 payload -> sealed text; anything else is not one. */
async function pushSealedText(data) {
  if (!data) return undefined
  try {
    const parsed = JSON.parse(await data.text())
    return parsed && parsed.v === 3 && typeof parsed.c === 'string' ? parsed.c : undefined
  } catch {
    return undefined
  }
}

function withTimeout(promise, ms) {
  let timer
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms)
  })
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer))
}

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })

      // Neutral wording — intentionally distinct from the label-resolved title
      // ("새 알림") so dev tests can tell resolution from the fallback. Matched
      // labels show their stored title; any other registered message shows
      // verbatim (dev: observe the exact forwarded payload); legacy payloads
      // without a message keep this hint. The resolved title is passed to
      // foreground clients too, so same-device testing sees it as well.
      const language = (self.navigator && self.navigator.language) || 'en'
      let title = language.toLowerCase().startsWith('ko') ? '알림' : 'New notification'
      // Chain-watch labels carry their own tag so they never replace an
      // incoming-payment notification (and vice versa).
      let tag = 'zappi-incoming'
      const sealed = await pushSealedText(event.data)
      if (sealed !== undefined) {
        const content = self.ZappiPushContent
        let shown = null
        if (content) {
          try {
            shown = await withTimeout(content.readPush(sealed, language), PUSH_CONTENT_TIMEOUT_MS)
          } catch {
            shown = null
          }
          // Not readable: the fixed line, under the shared tag so a run of them shows as one.
          title = shown ? shown.title : content.genericTitle(language)
          if (shown) tag = shown.tag
        }
      }

      const token = await pushMessageToken(event.data)
      if (token) {
        const record = await pushLabelRecord(token)
        const labelTitle = record && record.title ? record.title : undefined
        console.log('[push] payload m:', token, '→ resolved:', labelTitle ?? '(none — showing raw)')
        title = labelTitle || token
        if (record && typeof record.tag === 'string' && record.tag) tag = record.tag
      }

      // Foreground: the app owns the decision (the "hide while using the app"
      // setting). Hand the hint + resolved title to visible clients, they
      // notify or not.
      const visible = clients.filter((client) => client.visibilityState === 'visible')
      if (visible.length > 0) {
        for (const client of visible) client.postMessage({ type: 'zappi-push', title })
        return
      }

      await self.registration.showNotification(title, {
        tag,
        silent: true,
        data: { url: '/' },
      })
    })()
  )
})

// Swap notifications carry this tag (set from the stored label record); incoming-payment ones do not.
const SWAP_TAG = 'zappi-swap'

self.addEventListener('notificationclick', (event) => {
  const swap = event.notification.tag === SWAP_TAG
  event.notification.close()
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      const existing = clients[0]
      if (existing) {
        // The app decides what to do with the intent (after unlock, and only if a swap is in flight).
        if (swap) existing.postMessage({ type: 'zappi-push-open', target: 'swap-progress' })
        return existing.focus()
      }
      return self.clients.openWindow(swap ? '/?open=swap-progress' : '/')
    })()
  )
})
