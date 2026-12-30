import { beforeEach, describe, expect, it } from 'vitest'
import { notifyKeyPairOf } from '@/adapters/nostr/internal/notify-key'
import { derivePublicKey } from '@/adapters/nostr/internal/nostr-crypto'
import { sealPushContent } from '@/adapters/nostr/internal/push-content'
import { PushContentStore } from '@/adapters/runtime/push-content-store'
import { PUSH_CONFIG_STORE, PUSH_SEEN_KEY, openPushDb } from '@/adapters/runtime/push-db'
import { describePush, genericTitle, readPush, type PushSnapshot } from '@/sw/push-content'

const me = notifyKeyPairOf('0000000000000000000000000000000000000000000000000000000000000001')
const older = notifyKeyPairOf('0000000000000000000000000000000000000000000000000000000000000002')
const person = (n: number) => {
  const privateKeyHex = n.toString(16).padStart(64, '0')
  return { privateKeyHex, publicKeyHex: derivePublicKey(privateKeyHex) }
}
const alice = person(11)
const bob = person(22)
const NOW = 1_700_000_000_000
const seal = (who = alice, sats = 1000, to = me, at = NOW) => sealPushContent(who.privateKeyHex, to.publicKeyHex, { sats }, at)
const snapshot = (over: Partial<PushSnapshot> = {}): PushSnapshot => ({
  secrets: [me.privateKeyHex],
  friends: [{ pub: alice.publicKeyHex, name: '홍길동' }],
  seen: [],
  unit: 'sats',
  ...over,
})

describe('describePush', () => {
  it('names the friend and the amount, in the language of the device', () => {
    const blob = seal(alice, 1234567)
    expect(describePush(blob, snapshot(), NOW, 'ko-KR')?.title).toBe('홍길동 · 1,234,567 sats 입금')
    expect(describePush(blob, snapshot(), NOW, 'en-US')?.title).toBe('홍길동 · 1,234,567 sats received')
    expect(describePush(blob, snapshot(), NOW, 'ja')?.title).toBe('홍길동 · 1,234,567 sats 入金')
    expect(describePush(blob, snapshot(), NOW, 'es-MX')?.title).toBe('홍길동 · 1,234,567 sats recibidos')
    expect(describePush(blob, snapshot(), NOW, 'id')?.title).toBe('홍길동 · 1.234.567 sats diterima')
    // A language without text falls back to English words, with the number written the way the device writes it.
    expect(describePush(blob, snapshot(), NOW, 'fr-FR')?.title).toBe(`홍길동 · ${(1234567).toLocaleString('fr-FR')} sats received`)
  })

  it('shows the amount alone for a friend I have no contact for', () => {
    const shown = describePush(seal(), snapshot({ friends: [{ pub: alice.publicKeyHex, name: null }] }), NOW, 'ko')
    expect(shown?.title).toBe('1,000 sats 입금')
  })

  it('gives each payment its own tag, so one does not replace another', () => {
    const a = describePush(seal(), snapshot(), NOW, 'ko')
    const b = describePush(seal(), snapshot(), NOW, 'ko')
    expect(a?.tag).toBe(`zappi-payment-${a?.id}`)
    expect(a?.tag).not.toBe(b?.tag)
  })

  it('opens a push sealed to the notify key before the last change', () => {
    const blob = seal(alice, 5, older)
    expect(describePush(blob, snapshot({ secrets: [me.privateKeyHex, older.privateKeyHex] }), NOW, 'ko')?.title).toBe('홍길동 · 5 sats 입금')
    expect(describePush(blob, snapshot(), NOW, 'ko')).toBeNull()
  })

  it('does not read what a friend did not write: another friend’s name cannot be put on it', () => {
    const fromBob = seal(bob)
    expect(describePush(fromBob, snapshot(), NOW, 'ko')).toBeNull()
    const named = describePush(fromBob, snapshot({ friends: [{ pub: alice.publicKeyHex, name: '홍길동' }, { pub: bob.publicKeyHex, name: '김철수' }] }), NOW, 'ko')
    expect(named?.title).toBe('김철수 · 1,000 sats 입금')
  })

  it('shows nothing for a push already shown, garbage, or no keys', () => {
    const blob = seal()
    const first = describePush(blob, snapshot(), NOW, 'ko')
    expect(describePush(blob, snapshot({ seen: [[first!.id, NOW]] }), NOW, 'ko')).toBeNull()
    expect(describePush('garbage', snapshot(), NOW, 'ko')).toBeNull()
    expect(describePush(blob, snapshot({ secrets: [] }), NOW, 'ko')).toBeNull()
    expect(describePush(blob, snapshot({ friends: [] }), NOW, 'ko')).toBeNull()
  })
})

describe('the amount follows the unit the user chose', () => {
  it('writes ₿ for bip177 and sats for sats, in every language', () => {
    const blob = seal(alice, 1234567)
    expect(describePush(blob, snapshot({ unit: 'bip177' }), NOW, 'ko-KR')?.title).toBe('홍길동 · ₿1,234,567 입금')
    expect(describePush(blob, snapshot({ unit: 'bip177' }), NOW, 'en-US')?.title).toBe('홍길동 · ₿1,234,567 received')
    expect(describePush(blob, snapshot({ unit: 'bip177' }), NOW, 'id')?.title).toBe('홍길동 · ₿1.234.567 diterima')
    expect(describePush(blob, snapshot({ unit: 'sats' }), NOW, 'ko-KR')?.title).toBe('홍길동 · 1,234,567 sats 입금')
  })

  it('says sat for one sat, like the app does', () => {
    expect(describePush(seal(alice, 1), snapshot({ unit: 'sats' }), NOW, 'en')?.title).toBe('홍길동 · 1 sat received')
    expect(describePush(seal(alice, 1), snapshot({ unit: 'bip177' }), NOW, 'en')?.title).toBe('홍길동 · ₿1 received')
  })

  it('uses the app default (₿) when the page never kept a unit', () => {
    expect(describePush(seal(), snapshot({ unit: undefined }), NOW, 'ko')?.title).toBe('홍길동 · ₿1,000 입금')
  })

  it('reads the unit the page kept, and ₿ again once it is cleared', async () => {
    const store = new PushContentStore()
    await store.save({ secrets: [me.privateKeyHex], friends: [{ pub: alice.publicKeyHex, name: '홍길동' }], unit: 'bip177' })
    expect((await readPush(seal(alice, 1000, me, Date.now()), 'ko'))?.title).toBe('홍길동 · ₿1,000 입금')
    await store.save({ secrets: [me.privateKeyHex], friends: [{ pub: alice.publicKeyHex, name: '홍길동' }], unit: 'sats' })
    expect((await readPush(seal(alice, 1000, me, Date.now()), 'ko'))?.title).toBe('홍길동 · 1,000 sats 입금')
  })
})

describe('genericTitle', () => {
  it('is the fixed line in the language of the device', () => {
    expect(genericTitle('ko-KR')).toBe('입금이 도착했어요')
    expect(genericTitle('en-US')).toBe('Payment received')
    expect(genericTitle('de')).toBe('Payment received')
  })
})

describe('readPush', () => {
  const state = { secrets: [me.privateKeyHex], friends: [{ pub: alice.publicKeyHex, name: '홍길동' }], unit: 'sats' as const }
  const seen = async (): Promise<unknown> => {
    const db = await openPushDb()
    try {
      return await new Promise((resolve) => {
        const get = db.transaction(PUSH_CONFIG_STORE, 'readonly').objectStore(PUSH_CONFIG_STORE).get(PUSH_SEEN_KEY)
        get.onsuccess = () => resolve(get.result)
      })
    } finally {
      db.close()
    }
  }
  const putSeen = async (ids: [string, number][]) => {
    const db = await openPushDb()
    await new Promise<void>((resolve) => {
      const tx = db.transaction(PUSH_CONFIG_STORE, 'readwrite')
      tx.objectStore(PUSH_CONFIG_STORE).put({ key: PUSH_SEEN_KEY, ids })
      tx.oncomplete = () => resolve()
    })
    db.close()
  }

  beforeEach(async () => {
    await new PushContentStore().clear()
  })

  it('reads what the page kept, and shows a push only once', async () => {
    await new PushContentStore().save(state)
    const blob = seal(alice, 1000, me, Date.now())

    const first = await readPush(blob, 'ko-KR')
    expect(first?.title).toBe('홍길동 · 1,000 sats 입금')
    expect(await readPush(blob, 'ko-KR')).toBeNull()
  })

  it('shows nothing when the page kept no keys, so the fixed line is shown', async () => {
    expect(await readPush(seal(alice, 1000, me, Date.now()), 'ko')).toBeNull()
  })

  it('shows nothing after the setting is turned off', async () => {
    const store = new PushContentStore()
    await store.save(state)
    await store.clear()

    expect(await readPush(seal(alice, 1000, me, Date.now()), 'ko')).toBeNull()
  })

  it('shows nothing where the worker has no IndexedDB', async () => {
    await new PushContentStore().save(state)
    const saved = globalThis.indexedDB
    // @ts-expect-error simulating the worker the iOS bug leaves without the API
    delete globalThis.indexedDB
    try {
      expect(await readPush(seal(alice, 1000, me, Date.now()), 'ko')).toBeNull()
    } finally {
      globalThis.indexedDB = saved
    }
  })

  it('forgets ids older than a day and keeps no more than a hundred', async () => {
    await new PushContentStore().save(state)
    const now = Date.now()
    const day = 24 * 60 * 60 * 1000
    const recent: [string, number][] = Array.from({ length: 120 }, (_, i) => [i.toString(16).padStart(16, '0'), now - 1000])
    await putSeen([['f'.repeat(16), now - day - 1], ...recent])

    await readPush(seal(alice, 1000, me, now), 'ko')

    const ids = (await seen() as { ids: [string, number][] }).ids
    expect(ids).toHaveLength(100)
    expect(ids.some(([id]) => id === 'f'.repeat(16))).toBe(false)
  })

  it('skips a malformed record instead of failing', async () => {
    const db = await openPushDb()
    await new Promise<void>((resolve) => {
      const tx = db.transaction(PUSH_CONFIG_STORE, 'readwrite')
      const store = tx.objectStore(PUSH_CONFIG_STORE)
      store.put({ key: 'notify', secrets: [1, null, me.privateKeyHex] })
      store.put({ key: 'friends', friends: [7, { pub: alice.publicKeyHex, name: 5 }, { name: 'x' }] })
      store.put({ key: PUSH_SEEN_KEY, ids: ['x', [1, 2], ['ab', 'c']] })
      store.put({ key: 'unit', unit: 7 })
      tx.oncomplete = () => resolve()
    })
    db.close()

    const shown = await readPush(seal(alice, 1000, me, Date.now()), 'ko')
    // A unit it cannot read is the app default.
    expect(shown?.title).toBe('₿1,000 입금')
  })
})
