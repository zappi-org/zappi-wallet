import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notifyKeyPairOf } from '@/adapters/nostr/internal/notify-key'
import { derivePublicKey } from '@/adapters/nostr/internal/nostr-crypto'
import { sealPushContent } from '@/adapters/nostr/internal/push-content'
import { PushContentStore } from '@/adapters/runtime/push-content-store'
import { PUSH_STORE_NAME, openPushDb } from '@/adapters/runtime/push-db'
import { genericTitle, readPush } from '@/sw/push-content'

// public/push-sw.js is plain script the service worker loads: run it as it is, in a worker made of fakes.
const SCRIPT = fs.readFileSync(path.resolve(process.cwd(), 'public/push-sw.js'), 'utf8')

const me = notifyKeyPairOf('0000000000000000000000000000000000000000000000000000000000000001')
const person = (n: number) => {
  const privateKeyHex = n.toString(16).padStart(64, '0')
  return { privateKeyHex, publicKeyHex: derivePublicKey(privateKeyHex) }
}
const alice = person(11)
const bob = person(22)
const sealed = (who = alice, sats = 1000) => sealPushContent(who.privateKeyHex, me.publicKeyHex, { sats }, Date.now())

type Listener = (event: unknown) => void

function worker(over: { language?: string; content?: unknown; visible?: boolean } = {}) {
  const listeners: Record<string, Listener> = {}
  const showNotification = vi.fn(async (_title: string, _options?: Record<string, unknown>) => {})
  const postMessage = vi.fn()
  const scope = {
    addEventListener: (type: string, fn: Listener) => { listeners[type] = fn },
    navigator: { language: over.language ?? 'ko-KR' },
    clients: { matchAll: async () => (over.visible ? [{ visibilityState: 'visible', postMessage }] : []) },
    registration: { showNotification },
    ZappiPushContent: 'content' in over ? over.content : { readPush, genericTitle },
  }
  new Function('self', 'indexedDB', SCRIPT)(scope, indexedDB)
  return {
    showNotification, postMessage,
    async push(payload: unknown) {
      let done: Promise<unknown> = Promise.resolve()
      listeners.push({
        data: payload === undefined ? null : { text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)) },
        waitUntil: (p: Promise<unknown>) => { done = p },
      })
      await done
    },
  }
}

describe('push-sw.js with a v3 push', () => {
  beforeEach(async () => {
    await new PushContentStore().clear()
    await new PushContentStore().save({ secrets: [me.privateKeyHex], friends: [{ pub: alice.publicKeyHex, name: '홍길동' }], unit: 'sats' })
  })
  afterEach(() => vi.useRealTimers())

  it('shows who paid and how much when the push is from a friend', async () => {
    const w = worker()
    await w.push({ v: 3, c: sealed(alice, 2500) })

    expect(w.showNotification).toHaveBeenCalledTimes(1)
    const [title, options] = w.showNotification.mock.calls[0] as unknown as [string, { tag: string; silent: boolean; data: { url: string } }]
    expect(title).toBe('홍길동 · 2,500 sats 입금')
    expect(options.tag).toMatch(/^zappi-payment-[0-9a-f]{16}$/)
    expect(options).toMatchObject({ silent: true, data: { url: '/' } })
  })

  it('speaks the language of the device', async () => {
    const w = worker({ language: 'en-US' })
    await w.push({ v: 3, c: sealed() })

    expect(w.showNotification.mock.calls[0]?.[0]).toBe('홍길동 · 1,000 sats received')
  })

  it('shows the fixed line, under the shared tag, for a push from someone who is not a friend', async () => {
    const w = worker()
    await w.push({ v: 3, c: sealed(bob) })

    expect(w.showNotification).toHaveBeenCalledWith('입금이 도착했어요', expect.objectContaining({ tag: 'zappi-incoming' }))
  })

  it.each([
    ['garbage', { v: 3, c: 'garbage' }],
    ['an empty text', { v: 3, c: '' }],
  ])('shows the fixed line for %s', async (_name, payload) => {
    const w = worker()
    await w.push(payload)

    expect(w.showNotification).toHaveBeenCalledWith('입금이 도착했어요', expect.objectContaining({ tag: 'zappi-incoming' }))
  })

  it('shows the fixed line, not the text again, when the same push comes twice', async () => {
    const w = worker()
    const blob = sealed()
    await w.push({ v: 3, c: blob })
    await w.push({ v: 3, c: blob })

    expect(w.showNotification.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['홍길동 · 1,000 sats 입금', '입금이 도착했어요'])
  })

  it('shows the fixed line when reading fails or takes too long, because every push must show something', async () => {
    const throws = worker({ content: { readPush: async () => { throw new Error('boom') }, genericTitle } })
    await throws.push({ v: 3, c: sealed() })
    expect(throws.showNotification.mock.calls[0]?.[0]).toBe('입금이 도착했어요')

    vi.useFakeTimers()
    const slow = worker({ content: { readPush: () => new Promise(() => {}), genericTitle } })
    const pending = slow.push({ v: 3, c: sealed() })
    await vi.advanceTimersByTimeAsync(1500)
    await pending
    expect(slow.showNotification.mock.calls[0]?.[0]).toBe('입금이 도착했어요')
  })

  it('still shows its own neutral line when the content script is not there', async () => {
    const w = worker({ content: undefined })
    await w.push({ v: 3, c: sealed() })

    expect(w.showNotification.mock.calls[0]?.[0]).toBe('알림')
  })

  it('hands the text to the app instead of showing it while the app is open', async () => {
    const w = worker({ visible: true })
    await w.push({ v: 3, c: sealed(alice, 700) })

    expect(w.showNotification).not.toHaveBeenCalled()
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'zappi-push', title: '홍길동 · 700 sats 입금' })
  })

  it('shows the fixed line when the setting is off and the keys are gone', async () => {
    await new PushContentStore().clear()
    const w = worker()
    await w.push({ v: 3, c: sealed() })

    expect(w.showNotification.mock.calls[0]?.[0]).toBe('입금이 도착했어요')
  })
})

describe('push-sw.js with the pushes it already handled', () => {
  it('still shows a v2 label from the database', async () => {
    const db = await openPushDb()
    await new Promise<void>((resolve) => {
      const tx = db.transaction(PUSH_STORE_NAME, 'readwrite')
      tx.objectStore(PUSH_STORE_NAME).put({ token: 'tok-1', title: '새 알림' })
      tx.oncomplete = () => resolve()
    })
    db.close()

    const w = worker()
    await w.push({ v: 2, m: 'tok-1' })

    expect(w.showNotification).toHaveBeenCalledWith('새 알림', expect.objectContaining({ tag: 'zappi-incoming' }))
  })

  it('still shows the neutral line for a push with no payload', async () => {
    const w = worker()
    await w.push(undefined)

    expect(w.showNotification.mock.calls[0]?.[0]).toBe('알림')
  })

  it('does not take a v3 push for a v2 one', async () => {
    const w = worker()
    await w.push({ v: 3, c: sealed(), m: 'tok-1' })

    expect(w.showNotification.mock.calls[0]?.[0]).not.toBe('tok-1')
  })
})
