import { beforeEach, describe, expect, it } from 'vitest'
import { PushContentStore } from '@/adapters/runtime/push-content-store'
import { PUSH_CONFIG_STORE, PUSH_FRIENDS_KEY, PUSH_NOTIFY_KEY, PUSH_SEEN_KEY, PUSH_UNIT_KEY, openPushDb } from '@/adapters/runtime/push-db'

async function read(key: string): Promise<Record<string, unknown> | undefined> {
  const db = await openPushDb()
  try {
    return await new Promise((resolve, reject) => {
      const get = db.transaction(PUSH_CONFIG_STORE, 'readonly').objectStore(PUSH_CONFIG_STORE).get(key)
      get.onsuccess = () => resolve(get.result as Record<string, unknown> | undefined)
      get.onerror = () => reject(get.error)
    })
  } finally {
    db.close()
  }
}

async function put(record: Record<string, unknown>): Promise<void> {
  const db = await openPushDb()
  await new Promise<void>((resolve) => {
    const tx = db.transaction(PUSH_CONFIG_STORE, 'readwrite')
    tx.objectStore(PUSH_CONFIG_STORE).put(record)
    tx.oncomplete = () => resolve()
  })
  db.close()
}

describe('PushContentStore', () => {
  beforeEach(async () => {
    await new PushContentStore().clear()
  })

  it('keeps the notify keys and the friends where the service worker reads them', async () => {
    await new PushContentStore().save({ secrets: ['aa', 'bb'], friends: [{ pub: 'cc', name: '홍길동' }, { pub: 'dd', name: null }] })

    expect(await read(PUSH_NOTIFY_KEY)).toEqual({ key: PUSH_NOTIFY_KEY, secrets: ['aa', 'bb'] })
    expect(await read(PUSH_FRIENDS_KEY)).toEqual({
      key: PUSH_FRIENDS_KEY,
      friends: [{ pub: 'cc', name: '홍길동' }, { pub: 'dd', name: null }],
    })
  })

  it('replaces what it kept before and leaves the ids the service worker has shown', async () => {
    await put({ key: PUSH_SEEN_KEY, ids: [['ab', 1]] })
    const store = new PushContentStore()
    await store.save({ secrets: ['aa'], friends: [] })
    await store.save({ secrets: ['bb'], friends: [{ pub: 'cc', name: 'x' }] })

    expect(await read(PUSH_NOTIFY_KEY)).toEqual({ key: PUSH_NOTIFY_KEY, secrets: ['bb'] })
    expect(await read(PUSH_SEEN_KEY)).toEqual({ key: PUSH_SEEN_KEY, ids: [['ab', 1]] })
  })

  it('clears the keys, the names and the shown ids, so a turned off setting or a logout leaves nothing to read with', async () => {
    const store = new PushContentStore()
    await store.save({ secrets: ['aa'], friends: [{ pub: 'cc', name: 'x' }] })
    await put({ key: PUSH_SEEN_KEY, ids: [['ab', 1]] })

    await store.clear()

    for (const key of [PUSH_NOTIFY_KEY, PUSH_FRIENDS_KEY, PUSH_SEEN_KEY]) expect(await read(key)).toBeUndefined()
  })

  it('leaves the rest of the database alone', async () => {
    await put({ key: 'push-intent', label: 'x' })
    await new PushContentStore().clear()

    expect(await read('push-intent')).toEqual({ key: 'push-intent', label: 'x' })
  })

  it('does nothing where there is no IndexedDB', async () => {
    const saved = globalThis.indexedDB
    // @ts-expect-error simulating a worker where the API is missing
    delete globalThis.indexedDB
    try {
      await expect(new PushContentStore().save({ secrets: [], friends: [] })).resolves.toBeUndefined()
      await expect(new PushContentStore().clear()).resolves.toBeUndefined()
    } finally {
      globalThis.indexedDB = saved
    }
  })

  it('keeps the unit for the service worker, ₿ when none is given, and drops it on clear', async () => {
    const store = new PushContentStore()
    await store.save({ secrets: ['aa'], friends: [], unit: 'sats' })
    expect(await read(PUSH_UNIT_KEY)).toEqual({ key: PUSH_UNIT_KEY, unit: 'sats' })
    await store.save({ secrets: ['aa'], friends: [] })
    expect(await read(PUSH_UNIT_KEY)).toEqual({ key: PUSH_UNIT_KEY, unit: 'bip177' })
    await store.clear()
    expect(await read(PUSH_UNIT_KEY)).toBeUndefined()
  })
})
