import { describe, expect, it, vi } from 'vitest'
import { deriveInboxKeyPair } from '@/adapters/nostr/internal/inbox-key'
import { notifyKeyPairOf } from '@/adapters/nostr/internal/notify-key'
import { createInboxKeys, MAX_RETIRED_INBOX_KEYS, rotateOnFriendEnded } from '@/composition/inbox-keys'

const SEED = new Uint8Array(64).map((_, i) => i + 1)
const pub = (n: number) => deriveInboxKeyPair(SEED, n).publicKeyHex

function notifyStore(initial: string | null = null) {
  let value = initial
  return { get: vi.fn(() => value), set: vi.fn((v: string) => { value = v }), clear: vi.fn(() => { value = null }) }
}

function store(initial = 0) {
  let value = initial
  return { get: vi.fn(() => value), set: vi.fn((v: number) => { value = v }), peek: () => value }
}

describe('createInboxKeys', () => {
  it('gives the key of the number it found', () => {
    expect(createInboxKeys({ getSeed: () => SEED, epoch: store(2), notifyKey: notifyStore() }).current()).toEqual(deriveInboxKeyPair(SEED, 2))
  })

  it('keeps that key when the number is raised later, so the card and the subscription never name two keys', () => {
    const epoch = store(0)
    const keys = createInboxKeys({ getSeed: () => SEED, epoch, notifyKey: notifyStore() })

    const first = keys.current()
    epoch.set(2)

    expect(keys.current()).toEqual(first)
    expect(first).toEqual(deriveInboxKeyPair(SEED, 0))
  })

  it('makes the key once the seed appears, with the number it finds then', () => {
    let seed: Uint8Array | null = null
    const keys = createInboxKeys({ getSeed: () => seed, epoch: store(1), notifyKey: notifyStore() })

    expect(keys.current()).toBeNull()
    seed = SEED

    expect(keys.current()).toEqual(deriveInboxKeyPair(SEED, 1))
  })

  it('gives none while the wallet has no seed', () => {
    const keys = createInboxKeys({ getSeed: () => null, epoch: store(), notifyKey: notifyStore() })

    expect(keys.current()).toBeNull()
    expect(keys.retired()).toEqual([])
  })

  describe('rotate', () => {
    it('makes the next key the current one, keeps the number, and says so', () => {
      const epoch = store(0)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch, notifyKey: notifyStore() })

      expect(keys.rotate()).toBe(true)

      expect(keys.current()?.publicKeyHex).toBe(pub(1))
      expect(epoch.peek()).toBe(1)
    })

    it('goes up once for friends ending one after another, until a card has named the new key', () => {
      const epoch = store(0)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch, notifyKey: notifyStore() })

      expect([keys.rotate(), keys.rotate(), keys.rotate()]).toEqual([true, false, false])

      expect(keys.current()?.publicKeyHex).toBe(pub(1))
      expect(epoch.peek()).toBe(1)
    })

    it('goes up again once a card has named the new key', () => {
      const epoch = store(0)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch, notifyKey: notifyStore() })
      keys.rotate()

      keys.expose()

      expect(keys.rotate()).toBe(true)
      expect(keys.current()?.publicKeyHex).toBe(pub(2))
    })

    it('stays the same when the current key was only read, not put in a card', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(0), notifyKey: notifyStore() })
      keys.rotate()

      keys.current()
      keys.retired()

      expect(keys.rotate()).toBe(false)
    })

    it('goes past a number a restore raised during the run, never back to one already used', () => {
      const epoch = store(0)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch, notifyKey: notifyStore() })
      keys.current()
      epoch.set(4) // a backup restored a higher number

      keys.rotate()

      expect(keys.current()?.publicKeyHex).toBe(pub(5))
      expect(epoch.peek()).toBe(5)
    })

    it('works before the key was ever read', () => {
      const epoch = store(2)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch, notifyKey: notifyStore() })

      keys.rotate()

      expect(keys.current()?.publicKeyHex).toBe(pub(3))
    })
  })

  describe('expose', () => {
    it('gives the current key', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(2), notifyKey: notifyStore() })

      expect(keys.expose()).toEqual(keys.current())
    })

    it('gives none while the wallet has no seed, and does not mark the key as named', () => {
      let seed: Uint8Array | null = null
      const keys = createInboxKeys({ getSeed: () => seed, epoch: store(0), notifyKey: notifyStore() })
      keys.rotate()

      expect(keys.expose()).toBeNull()
      seed = SEED

      expect(keys.rotate()).toBe(false)
    })
  })

  describe('retired', () => {
    it('is empty at the first key', () => {
      expect(createInboxKeys({ getSeed: () => SEED, epoch: store(0), notifyKey: notifyStore() }).retired()).toEqual([])
    })

    it('lists the keys before the current one, newest first', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(3), notifyKey: notifyStore() })

      expect(keys.retired().map((k) => k.publicKeyHex)).toEqual([pub(2), pub(1), pub(0)])
    })

    it('gains the old key when it rotates', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(0), notifyKey: notifyStore() })

      keys.rotate()

      expect(keys.retired().map((k) => k.publicKeyHex)).toEqual([pub(0)])
    })

    it('holds at most a few, dropping the oldest', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(9), notifyKey: notifyStore() })

      const list = keys.retired().map((k) => k.publicKeyHex)

      expect(list).toHaveLength(MAX_RETIRED_INBOX_KEYS)
      expect(list[0]).toBe(pub(8))
      expect(list[list.length - 1]).toBe(pub(9 - MAX_RETIRED_INBOX_KEYS))
    })

    it('never includes the current key', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(5), notifyKey: notifyStore() })

      expect(keys.retired().map((k) => k.publicKeyHex)).not.toContain(keys.current()?.publicKeyHex)
    })

    it('keeps the key this run began with when a restore raised the number and a rotation jumped past it', () => {
      const epoch = store(0)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch, notifyKey: notifyStore() })
      keys.current() // friends hold cards naming key 0
      epoch.set(9) // a backup brought a far higher number

      keys.rotate()

      expect(keys.retired().map((k) => k.publicKeyHex)).toContain(pub(0))
      expect(keys.current()?.publicKeyHex).toBe(pub(10))
    })

    it('lists each key once', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(2), notifyKey: notifyStore() })
      keys.current()
      keys.expose()
      keys.rotate()

      const list = keys.retired().map((k) => k.publicKeyHex)

      expect(new Set(list).size).toBe(list.length)
    })
  })
})

describe('rotateOnFriendEnded', () => {
  function setup() {
    let handler: () => void = () => {}
    const off = vi.fn()
    const eventBus = { on: vi.fn((_type: string, h: () => void) => { handler = h; return off }) }
    const inboxKeys = { rotate: vi.fn(() => true) }
    const incomingSubscription = { refresh: vi.fn() }
    const stop = rotateOnFriendEnded({ eventBus: eventBus as never, inboxKeys, incomingSubscription })
    return { eventBus, inboxKeys, incomingSubscription, fire: () => handler(), stop, off }
  }

  it('listens for a friend ending', () => {
    expect(setup().eventBus.on).toHaveBeenCalledExactlyOnceWith('relation:friend-ended', expect.any(Function))
  })

  it('does nothing until a friend ends', () => {
    const { inboxKeys, incomingSubscription } = setup()

    expect(inboxKeys.rotate).not.toHaveBeenCalled()
    expect(incomingSubscription.refresh).not.toHaveBeenCalled()
  })

  it('replaces the key, and only then opens the subscriptions again, so they listen on the new one', () => {
    const { inboxKeys, incomingSubscription, fire } = setup()
    const order: string[] = []
    inboxKeys.rotate.mockImplementation(() => { order.push('rotate'); return true })
    incomingSubscription.refresh.mockImplementation(() => order.push('refresh'))

    fire()

    expect(order).toEqual(['rotate', 'refresh'])
  })

  it('does it again for the next friend that ends', () => {
    const { inboxKeys, fire } = setup()

    fire()
    fire()

    expect(inboxKeys.rotate).toHaveBeenCalledTimes(2)
  })

  it('leaves the subscriptions alone when there was no new key to listen on', () => {
    const { inboxKeys, incomingSubscription, fire } = setup()
    inboxKeys.rotate.mockReturnValue(false)

    fire()

    expect(incomingSubscription.refresh).not.toHaveBeenCalled()
  })

  it('does not let a failure travel back into the block or removal that was just saved', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { inboxKeys, fire } = setup()
    inboxKeys.rotate.mockImplementation(() => { throw new Error('boom') })

    expect(() => fire()).not.toThrow()
    warn.mockRestore()
  })

  it('does not let the subscriptions failing to open again travel back either', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { incomingSubscription, fire } = setup()
    incomingSubscription.refresh.mockImplementation(() => { throw new Error('boom') })

    expect(() => fire()).not.toThrow()
    warn.mockRestore()
  })

  it('gives back how to stop listening', () => {
    const { stop, off } = setup()

    stop()

    expect(off).toHaveBeenCalledOnce()
  })
})

describe('the notify key', () => {
  const SECRET = '0'.repeat(63) + '7'

  it('is made the first time it is asked for, and is not the receive key nor made from the seed', () => {
    const notifyKey = notifyStore()
    const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(2), notifyKey })

    const made = keys.notifyCurrent()

    expect(made.privateKeyHex).toMatch(/^[0-9a-f]{64}$/)
    expect(made.publicKeyHex).not.toBe(keys.current()?.publicKeyHex)
    expect(notifyKey.set).toHaveBeenCalledWith(made.privateKeyHex)
    // The same seed on another device gives another key: nothing of the seed is in it.
    expect(createInboxKeys({ getSeed: () => SEED, epoch: store(2), notifyKey: notifyStore() }).notifyCurrent()).not.toEqual(made)
  })

  it('stays the same while it is kept, also after a restart', () => {
    const notifyKey = notifyStore()
    const first = createInboxKeys({ getSeed: () => SEED, epoch: store(), notifyKey }).notifyCurrent()
    const afterRestart = createInboxKeys({ getSeed: () => SEED, epoch: store(), notifyKey }).notifyCurrent()

    expect(afterRestart).toEqual(first)
    expect(notifyKey.set).toHaveBeenCalledTimes(1)
  })

  it('uses the key it finds in the store', () => {
    expect(createInboxKeys({ getSeed: () => null, epoch: store(), notifyKey: notifyStore(SECRET) }).notifyCurrent()).toEqual(notifyKeyPairOf(SECRET))
  })

  it('needs no seed', () => {
    expect(createInboxKeys({ getSeed: () => null, epoch: store(), notifyKey: notifyStore() }).notifyCurrent().privateKeyHex).toMatch(/^[0-9a-f]{64}$/)
  })

  it('is thrown away on discard, and the next one is a different key', () => {
    const notifyKey = notifyStore()
    const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(), notifyKey })
    const first = keys.notifyCurrent()
    keys.notifyDiscard()

    expect(notifyKey.clear).toHaveBeenCalledTimes(1)
    expect(keys.notifyCurrent()).not.toEqual(first)
  })

  it('does not change when a friend ends and the receive key does', () => {
    const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(), notifyKey: notifyStore() })
    keys.expose()
    const before = keys.notifyCurrent()

    keys.rotate()

    expect(keys.notifyCurrent()).toEqual(before)
  })
})
