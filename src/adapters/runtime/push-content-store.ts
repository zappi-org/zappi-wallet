import { PUSH_CONFIG_STORE, PUSH_FRIENDS_KEY, PUSH_NOTIFY_KEY, PUSH_SEEN_KEY, PUSH_UNIT_KEY, openPushDb, type PushUnit } from './push-db'

/** A friend the service worker may name: their key, and what I call them (null when I have no contact for them). */
export interface PushContentFriend {
  pub: string
  name: string | null
}

export interface PushContentState {
  /** Notify secret keys, newest first. */
  secrets: string[]
  friends: PushContentFriend[]
  /** How amounts are written in the title; the app's own default when left out. */
  unit?: PushUnit
}

/**
 * Puts what the service worker needs to show a push's text where it can read it: the notify keys and the
 * friends' names. Nothing else of the wallet goes here. `clear` is for turning the setting off and for logout.
 */
export class PushContentStore {
  async save(state: PushContentState): Promise<void> {
    if (typeof indexedDB === 'undefined') return
    const db = await openPushDb()
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(PUSH_CONFIG_STORE, 'readwrite')
        const store = tx.objectStore(PUSH_CONFIG_STORE)
        store.put({ key: PUSH_NOTIFY_KEY, secrets: state.secrets })
        store.put({ key: PUSH_FRIENDS_KEY, friends: state.friends })
        store.put({ key: PUSH_UNIT_KEY, unit: state.unit ?? 'bip177' })
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
  }

  async clear(): Promise<void> {
    if (typeof indexedDB === 'undefined') return
    const db = await openPushDb()
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(PUSH_CONFIG_STORE, 'readwrite')
        const store = tx.objectStore(PUSH_CONFIG_STORE)
        for (const key of [PUSH_NOTIFY_KEY, PUSH_FRIENDS_KEY, PUSH_SEEN_KEY, PUSH_UNIT_KEY]) store.delete(key)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
  }
}
