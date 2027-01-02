import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CARD_REFRESH_DELAY_MS, CardRefresher } from '@/composition/card-refresher'
import { SETTINGS_SYNC_RETRY_MS } from '@/composition/settings-sync'

const A: { mints: string[]; relays: string[]; inboxPub?: string } = { mints: ['https://a.example', 'https://b.example'], relays: ['wss://r1.example', 'wss://r2.example'] }

function memoryStore(initial: string | null = null) {
  let value = initial
  return { get: () => value, set: (v: string) => { value = v }, peek: () => value }
}

type Send = ReturnType<typeof sendMock>
const sendMock = () => vi.fn<(only?: string[]) => Promise<{ sent: number; missed: string[] }>>().mockResolvedValue({ sent: 2, missed: [] })

function setup(over: { source?: typeof A; stored?: string | null; send?: Send } = {}) {
  let source = over.source ?? A
  let onChange: () => void = () => {}
  const off = vi.fn()
  const relation = { sendCardToFriends: over.send ?? sendMock() }
  const store = memoryStore(over.stored ?? null)
  const make = () => new CardRefresher(relation, () => source, (cb) => { onChange = cb; return off }, store)
  const refresher = make()
  // A first start takes the current card as what friends hold, so the tests that change settings start from there.
  if (over.stored === undefined) new CardRefresher(relation, () => source, () => () => {}, store).start()
  return {
    relation, store, off, make, refresher,
    change: (next: typeof A) => { source = next; onChange() },
    poke: () => onChange(),
  }
}
const wait = () => vi.advanceTimersByTimeAsync(CARD_REFRESH_DELAY_MS)
const other = { mints: ['https://c.example'], relays: ['wss://r1.example'] }

describe('CardRefresher', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  describe('the receive key', () => {
    const KEY = 'ab'.repeat(32)

    it('is sent to friends the first time the card carries one, so they learn where to write', async () => {
      const { relation, refresher, change } = setup()
      refresher.start()

      change({ ...A, inboxPub: KEY })
      await wait()

      expect(relation.sendCardToFriends).toHaveBeenCalledOnce()
    })

    it('is sent again when the key changes', async () => {
      const { relation, refresher, change } = setup({ source: { ...A, inboxPub: KEY } })
      refresher.start()

      change({ ...A, inboxPub: 'cd'.repeat(32) })
      await wait()

      expect(relation.sendCardToFriends).toHaveBeenCalledOnce()
    })

    it('is sent at the next start when the app was updated and the card now carries a key', async () => {
      // Friends hold the card of the last run, which had no key.
      const old = setup()
      old.refresher.start()
      const { relation, make } = { relation: old.relation, make: () => new CardRefresher(old.relation, () => ({ ...A, inboxPub: KEY }), () => () => {}, old.store) }

      make().start()
      await wait()

      expect(relation.sendCardToFriends).toHaveBeenCalledOnce()
    })

    it('is not sent again for a key that is the same', async () => {
      const { relation, refresher, poke } = setup({ source: { ...A, inboxPub: KEY } })
      refresher.start()

      poke()
      await wait()

      expect(relation.sendCardToFriends).not.toHaveBeenCalled()
    })

    it('is not sent for a key a card would leave out, which changes nothing friends hold', async () => {
      const { relation, refresher, change } = setup()
      refresher.start()

      change({ ...A, inboxPub: 'not a key' })
      await wait()

      expect(relation.sendCardToFriends).not.toHaveBeenCalled()
    })
  })

  describe('what counts as a change', () => {
    it('sends the card to friends after the mints change', async () => {
      const { relation, refresher, change } = setup()
      refresher.start()

      change({ mints: ['https://a.example', 'https://c.example'], relays: A.relays })
      expect(relation.sendCardToFriends).not.toHaveBeenCalled()
      await wait()

      expect(relation.sendCardToFriends).toHaveBeenCalledOnce()
    })

    it('sends the card after a relay is added or removed', async () => {
      const { relation, refresher, change } = setup()
      refresher.start()

      change({ mints: A.mints, relays: ['wss://r1.example'] })
      await wait()

      expect(relation.sendCardToFriends).toHaveBeenCalledOnce()
    })

    it('sends the card when the first mint changes, since the order may signal a preference', async () => {
      const { relation, refresher, change } = setup()
      refresher.start()

      change({ mints: [...A.mints].reverse(), relays: A.relays })
      await wait()

      expect(relation.sendCardToFriends).toHaveBeenCalledOnce()
    })

    it('sends nothing when only the relay order changed', async () => {
      const { relation, refresher, change } = setup()
      refresher.start()

      change({ mints: A.mints, relays: [...A.relays].reverse() })
      await wait()

      expect(relation.sendCardToFriends).not.toHaveBeenCalled()
    })

    it.each([
      ['an address the card leaves out (not https, not wss)', { mints: [...A.mints, 'http://insecure.example'], relays: [...A.relays, 'ws://insecure.example'] }],
      ['the same mint written with a trailing slash', { mints: ['https://a.example/', 'https://b.example'], relays: A.relays }],
      ['a repeated mint', { mints: [...A.mints, 'https://a.example'], relays: A.relays }],
    ])('sends nothing for %s, since the card would be the same', async (_name, next) => {
      const { relation, refresher, change } = setup()
      refresher.start()

      change(next)
      await wait()

      expect(relation.sendCardToFriends).not.toHaveBeenCalled()
    })

    it('sends nothing for a change elsewhere in the settings, which looks the same to the card', async () => {
      const { relation, refresher, poke } = setup()
      refresher.start()

      poke()
      await wait()

      expect(relation.sendCardToFriends).not.toHaveBeenCalled()
    })
  })

  describe('when it sends', () => {
    it('sends one card for several changes in a row, after the last one is quiet', async () => {
      const { relation, refresher, change } = setup()
      refresher.start()

      change({ mints: ['https://a.example'], relays: ['wss://r1.example'] })
      await vi.advanceTimersByTimeAsync(CARD_REFRESH_DELAY_MS - 1)
      change(other)
      await vi.advanceTimersByTimeAsync(2)
      expect(relation.sendCardToFriends).not.toHaveBeenCalled() // the wait restarted with the last change
      await wait()

      expect(relation.sendCardToFriends).toHaveBeenCalledOnce()
    })

    it('sends nothing when the change was undone before the wait ended', async () => {
      const { relation, refresher, change } = setup()
      refresher.start()

      change(other)
      change(A)
      await wait()

      expect(relation.sendCardToFriends).not.toHaveBeenCalled()
    })

    it('does not send the same card again for the same settings', async () => {
      const { relation, refresher, change } = setup()
      refresher.start()

      change(other)
      await wait()
      change({ ...other })
      await wait()

      expect(relation.sendCardToFriends).toHaveBeenCalledOnce()
    })

    it('sends nothing after it is stopped, and stops listening', async () => {
      const { relation, refresher, change, off } = setup()
      refresher.start()
      change(other)

      await refresher.stop()
      await wait()

      expect(relation.sendCardToFriends).not.toHaveBeenCalled()
      expect(off).toHaveBeenCalledOnce()
    })

    it('listens only once when started twice', () => {
      const listen = vi.fn(() => vi.fn())
      const refresher = new CardRefresher({ sendCardToFriends: sendMock() }, () => A, listen, memoryStore())

      refresher.start()
      refresher.start()

      expect(listen).toHaveBeenCalledOnce()
    })

    it('waits for a send that already started when it is stopped', async () => {
      let finish!: (r: { sent: number; missed: string[] }) => void
      const send = sendMock().mockReturnValue(new Promise((r) => { finish = r }))
      const { refresher, change } = setup({ send })
      refresher.start()
      change(other)
      await wait()

      let stopped = false
      const stopping = refresher.stop().then(() => { stopped = true })
      await Promise.resolve()
      expect(stopped).toBe(false)
      finish({ sent: 1, missed: [] })
      await stopping

      expect(stopped).toBe(true)
    })
  })

  describe('across restarts', () => {
    it('only records the card on the very first start and sends nothing', async () => {
      const { relation, store, refresher } = setup({ stored: null })

      refresher.start()
      await wait()

      expect(relation.sendCardToFriends).not.toHaveBeenCalled()
      expect(store.peek()).not.toBeNull()
    })

    it('sends a change that was made just before the app closed, the next time it starts', async () => {
      const first = setup()
      first.refresher.start()
      first.change(other)
      await first.refresher.stop() // closed inside the quiet wait: nothing was sent
      expect(first.relation.sendCardToFriends).not.toHaveBeenCalled()

      const second = new CardRefresher(first.relation, () => other, () => vi.fn(), first.store)
      second.start()
      await wait()

      expect(first.relation.sendCardToFriends).toHaveBeenCalledOnce()
    })

    it('does not send again on a start when nothing changed since the last send', async () => {
      const { relation, store, make, refresher, change } = setup()
      refresher.start()
      change(other)
      await wait()
      relation.sendCardToFriends.mockClear()

      await refresher.stop()
      new CardRefresher(relation, () => other, () => vi.fn(), store).start()
      await wait()

      expect(relation.sendCardToFriends).not.toHaveBeenCalled()
      void make
    })
  })

  describe('when sending goes wrong', () => {
    it('tries again at the next start when nobody could be reached', async () => {
      const send = sendMock().mockResolvedValue({ sent: 0, missed: ['a', 'b', 'c'] })
      const { relation, store, refresher, change } = setup({ send })
      refresher.start()
      const before = store.peek()

      change(other)
      await wait()
      expect(relation.sendCardToFriends).toHaveBeenCalledOnce()
      expect(store.peek()).toBe(before) // not recorded as sent

      send.mockResolvedValue({ sent: 3, missed: [] })
      await refresher.stop()
      new CardRefresher(relation, () => other, () => vi.fn(), store).start()
      await wait()

      expect(relation.sendCardToFriends).toHaveBeenCalledTimes(2)
    })

    it('sends again to the friends that were missed, and only them, until all have the card', async () => {
      const send = sendMock().mockResolvedValueOnce({ sent: 1, missed: ['b'] })
      const { store, refresher, change } = setup({ send })
      refresher.start()
      const before = store.peek()

      change(other)
      await wait()
      expect(send).toHaveBeenLastCalledWith(undefined)
      expect(store.peek()).toBe(before) // not recorded while a friend is missing

      await vi.advanceTimersByTimeAsync(SETTINGS_SYNC_RETRY_MS)
      expect(send).toHaveBeenLastCalledWith(['b'])
      expect(store.peek()).not.toBe(before)
    })

    it('keeps who was missed over a restart, but sends a changed card to everyone', async () => {
      const send = sendMock().mockResolvedValue({ sent: 1, missed: ['b'] })
      const { relation, store, refresher } = setup({ send })
      const missedStore = memoryStore()
      const start = (card: typeof A) => new CardRefresher(relation, () => card, () => vi.fn(), store, CARD_REFRESH_DELAY_MS, missedStore)
      await refresher.stop()

      const first = start(other)
      first.start()
      await wait()
      await first.stop()
      expect(send).toHaveBeenLastCalledWith(undefined)

      start(other).start() // a restart with the same card
      await wait()
      expect(send).toHaveBeenLastCalledWith(['b'])

      start({ mints: ['https://d.example'], relays: ['wss://r1.example'] }).start() // the card changed since
      await wait()
      expect(send).toHaveBeenLastCalledWith(undefined)
    })

    it('counts a send as done when there were no friends to send to', async () => {
      const send = sendMock().mockResolvedValue({ sent: 0, missed: [] })
      const { store, refresher, change } = setup({ send })
      refresher.start()
      const before = store.peek()

      change(other)
      await wait()

      expect(store.peek()).not.toBe(before)
    })

    it('survives a send that throws, and does not record it', async () => {
      const send = sendMock().mockRejectedValue(new Error('down'))
      const { store, refresher, change } = setup({ send })
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      refresher.start()
      const before = store.peek()

      change(other)
      await expect(wait()).resolves.not.toThrow()

      expect(send).toHaveBeenCalledOnce()
      expect(store.peek()).toBe(before)
    })
  })
})

describe('CardRefresher and my push target', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const TARGET = 'A'.repeat(1446) + '=='
  const OTHER = 'B'.repeat(1445) + 'A=='

  function setup(stored: string | null, pushTarget?: string) {
    let source: { mints: string[]; relays: string[]; pushTarget?: string } = { ...A, pushTarget }
    let onChange: () => void = () => {}
    const send = sendMock()
    const store = memoryStore(stored)
    const refresher = new CardRefresher({ sendCardToFriends: send }, () => source, (cb) => { onChange = cb; return () => {} }, store)
    return { send, store, refresher, set: (pushTarget?: string) => { source = { ...A, pushTarget }; onChange() } }
  }

  // What an app that did not know push targets recorded as sent: mints, relays and no receive key.
  const BEFORE = JSON.stringify([A.mints, [...A.relays].sort(), null])

  it('sends the card when push is turned on, replaced, and turned off', async () => {
    const { send, refresher, set } = setup(BEFORE)
    refresher.start()
    expect(send).not.toHaveBeenCalled() // upgrading alone sends nothing

    set(TARGET)
    await wait()
    expect(send).toHaveBeenCalledTimes(1)

    set(OTHER)
    await wait()
    expect(send).toHaveBeenCalledTimes(2)

    set(undefined)
    await wait()
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('sends nothing when the same target is set again', async () => {
    const { send, refresher, set } = setup(BEFORE)
    refresher.start()
    set(TARGET)
    await wait()
    set(TARGET)
    await wait()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('ignores a target that is not well formed: the card would not carry it', async () => {
    const { send, refresher, set } = setup(BEFORE)
    refresher.start()
    set('not a push target')
    await wait()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends after a restart if the target changed while the app was closed', async () => {
    const first = setup(BEFORE)
    first.refresher.start()
    first.set(TARGET)
    await wait()
    const sent = first.store.peek()

    // restarted with the same target: nothing to send, even after the delay
    const same = setup(sent, TARGET)
    same.refresher.start()
    await wait()
    expect(same.send).not.toHaveBeenCalled()

    const closed = setup(sent, TARGET)
    closed.refresher.start()
    closed.set(OTHER)
    await wait()
    expect(closed.send).toHaveBeenCalledTimes(1)
  })
})


describe('CardRefresher and my notify key', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const KEY = 'cd'.repeat(32)
  const OTHER = 'ef'.repeat(32)
  // What an app that did not know the notify key recorded as sent: mints, relays and no receive key.
  const BEFORE = JSON.stringify([A.mints, [...A.relays].sort(), null])

  function setup(stored: string | null, notifyPub?: string) {
    let source: { mints: string[]; relays: string[]; notifyPub?: string } = { ...A, notifyPub }
    let onChange: () => void = () => {}
    const send = sendMock()
    const store = memoryStore(stored)
    const refresher = new CardRefresher({ sendCardToFriends: send }, () => source, (cb) => { onChange = cb; return () => {} }, store)
    return { send, refresher, set: (next?: string) => { source = { ...A, notifyPub: next }; onChange() } }
  }

  it('sends the card when friends are first told the key, when it changes, and when it is withdrawn', async () => {
    const { send, refresher, set } = setup(BEFORE)
    refresher.start()
    expect(send).not.toHaveBeenCalled() // upgrading alone sends nothing

    set(KEY)
    await wait()
    expect(send).toHaveBeenCalledTimes(1)

    set(OTHER)
    await wait()
    expect(send).toHaveBeenCalledTimes(2)

    set(undefined)
    await wait()
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('ignores a key that is not one: the card would not carry it', async () => {
    const { send, refresher, set } = setup(BEFORE)
    refresher.start()
    set('not a key')
    await wait()
    expect(send).not.toHaveBeenCalled()
  })
})
