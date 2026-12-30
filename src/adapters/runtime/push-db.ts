/**
 * The IndexedDB the page and the service worker share. The service worker reads it when a push wakes it,
 * so what it holds is only what a push needs: label tokens, the registration intent, and the notify key
 * with the friend names that let it show who paid. Names live here so the service worker script can use
 * them without loading the app.
 */

export const PUSH_DB_NAME = 'zappi-push-labels'
export const PUSH_STORE_NAME = 'labels'
export const PUSH_CONFIG_STORE = 'config'

/** Config records for push content. All three are written by the page, except `seen`, which only the service worker writes. */
export const PUSH_NOTIFY_KEY = 'notify'
export const PUSH_FRIENDS_KEY = 'friends'
export const PUSH_SEEN_KEY = 'seen'
/** How the user wants amounts written: the same setting the app uses (`unitDisplay`). */
export const PUSH_UNIT_KEY = 'unit'
export type PushUnit = 'bip177' | 'sats'

/** Opens the database without asking for a version, so it never waits on or aborts another connection (iOS). */
export function openPushDb(): Promise<IDBDatabase> {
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
