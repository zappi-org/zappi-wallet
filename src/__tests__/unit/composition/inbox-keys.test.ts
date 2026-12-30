import { describe, expect, it, vi } from 'vitest'
import { deriveInboxKeyPair } from '@/adapters/nostr/internal/inbox-key'
import { deriveNotifyKeyPair } from '@/adapters/nostr/internal/notify-key'
import { createInboxKeys, MAX_RETIRED_INBOX_KEYS, rotateOnFriendEnded } from '@/composition/inbox-keys'

const SEED = new Uint8Array(64).map((_, i) => i + 1)
const pub = (n: number) => deriveInboxKeyPair(SEED, n).publicKeyHex

function store(initial = 0) {
  let value = initial
  return { get: vi.fn(() => value), set: vi.fn((v: number) => { value = v }), peek: () => value }
}

describe('createInboxKeys', () => {
  it('gives the key of the number it found', () => {
    expect(createInboxKeys({ getSeed: () => SEED, epoch: store(2) }).current()).toEqual(deriveInboxKeyPair(SEED, 2))
  })

  it('keeps that key when the number is raised later, so the card and the subscription never name two keys', () => {
    const epoch = store(0)
    const keys = createInboxKeys({ getSeed: () => SEED, epoch })

    const first = keys.current()
    epoch.set(2)

    expect(keys.current()).toEqual(first)
    expect(first).toEqual(deriveInboxKeyPair(SEED, 0))
  })

  it('makes the key once the seed appears, with the number it finds then', () => {
    let seed: Uint8Array | null = null
    const keys = createInboxKeys({ getSeed: () => seed, epoch: store(1) })

    expect(keys.current()).toBeNull()
    seed = SEED

    expect(keys.current()).toEqual(deriveInboxKeyPair(SEED, 1))
  })

  it('gives none while the wallet has no seed', () => {
    const keys = createInboxKeys({ getSeed: () => null, epoch: store() })

    expect(keys.current()).toBeNull()
    expect(keys.retired()).toEqual([])
  })

  describe('rotate', () => {
    it('makes the next key the current one, keeps the number, and says so', () => {
      const epoch = store(0)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch })

      expect(keys.rotate()).toBe(true)

      expect(keys.current()?.publicKeyHex).toBe(pub(1))
      expect(epoch.peek()).toBe(1)
    })

    it('goes up once for friends ending one after another, until a card has named the new key', () => {
      const epoch = store(0)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch })

      expect([keys.rotate(), keys.rotate(), keys.rotate()]).toEqual([true, false, false])

      expect(keys.current()?.publicKeyHex).toBe(pub(1))
      expect(epoch.peek()).toBe(1)
    })

    it('goes up again once a card has named the new key', () => {
      const epoch = store(0)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch })
      keys.rotate()

      keys.expose()

      expect(keys.rotate()).toBe(true)
      expect(keys.current()?.publicKeyHex).toBe(pub(2))
    })

    it('stays the same when the current key was only read, not put in a card', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(0) })
      keys.rotate()

      keys.current()
      keys.retired()

      expect(keys.rotate()).toBe(false)
    })

    it('goes past a number a restore raised during the run, never back to one already used', () => {
      const epoch = store(0)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch })
      keys.current()
      epoch.set(4) // a backup restored a higher number

      keys.rotate()

      expect(keys.current()?.publicKeyHex).toBe(pub(5))
      expect(epoch.peek()).toBe(5)
    })

    it('works before the key was ever read', () => {
      const epoch = store(2)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch })

      keys.rotate()

      expect(keys.current()?.publicKeyHex).toBe(pub(3))
    })
  })

  describe('expose', () => {
    it('gives the current key', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(2) })

      expect(keys.expose()).toEqual(keys.current())
    })

    it('gives none while the wallet has no seed, and does not mark the key as named', () => {
      let seed: Uint8Array | null = null
      const keys = createInboxKeys({ getSeed: () => seed, epoch: store(0) })
      keys.rotate()

      expect(keys.expose()).toBeNull()
      seed = SEED

      expect(keys.rotate()).toBe(false)
    })
  })

  describe('retired', () => {
    it('is empty at the first key', () => {
      expect(createInboxKeys({ getSeed: () => SEED, epoch: store(0) }).retired()).toEqual([])
    })

    it('lists the keys before the current one, newest first', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(3) })

      expect(keys.retired().map((k) => k.publicKeyHex)).toEqual([pub(2), pub(1), pub(0)])
    })

    it('gains the old key when it rotates', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(0) })

      keys.rotate()

      expect(keys.retired().map((k) => k.publicKeyHex)).toEqual([pub(0)])
    })

    it('holds at most a few, dropping the oldest', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(9) })

      const list = keys.retired().map((k) => k.publicKeyHex)

      expect(list).toHaveLength(MAX_RETIRED_INBOX_KEYS)
      expect(list[0]).toBe(pub(8))
      expect(list[list.length - 1]).toBe(pub(9 - MAX_RETIRED_INBOX_KEYS))
    })

    it('never includes the current key', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(5) })

      expect(keys.retired().map((k) => k.publicKeyHex)).not.toContain(keys.current()?.publicKeyHex)
    })

    it('keeps the key this run began with when a restore raised the number and a rotation jumped past it', () => {
      const epoch = store(0)
      const keys = createInboxKeys({ getSeed: () => SEED, epoch })
      keys.current() // friends hold cards naming key 0
      epoch.set(9) // a backup brought a far higher number

      keys.rotate()

      expect(keys.retired().map((k) => k.publicKeyHex)).toContain(pub(0))
      expect(keys.current()?.publicKeyHex).toBe(pub(10))
    })

    it('lists each key once', () => {
      const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(2) })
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
  const notifyPub = (n: number) => deriveNotifyKeyPair(SEED, n).publicKeyHex

  it('is made from the same number as the receive key, and is not the receive key', () => {
    const keys = createInboxKeys({ getSeed: () => SEED, epoch: store(2) })

    expect(keys.notifyCurrent()).toEqual(deriveNotifyKeyPair(SEED, 2))
    expect(keys.notifyCurrent()?.publicKeyHex).not.toBe(keys.current()?.publicKeyHex)
  })

  it('is none while the wallet has no seed, and has no earlier keys', () => {
    const keys = createInboxKeys({ getSeed: () => null, epoch: store(3) })

    expect(keys.notifyCurrent()).toBeNull()
    expect(keys.notifyRetired()).toEqual([])
  })

  it('changes with the receive key, and keeps the last one and the one this run began with', () => {
    const epoch = store(0)
    const keys = createInboxKeys({ getSeed: () => SEED, epoch })
    keys.expose()

    for (let i = 0; i < 4; i++) {
      keys.rotate()
      keys.expose()
    }

    expect(keys.notifyCurrent()?.publicKeyHex).toBe(notifyPub(4))
    // Not the whole run of receive keys: each key tried costs a push the work of every friend.
    expect(keys.notifyRetired().map((k) => k.publicKeyHex)).toEqual([notifyPub(3), notifyPub(0)])
  })

  it('has no earlier keys before the first change', () => {
    expect(createInboxKeys({ getSeed: () => SEED, epoch: store(0) }).notifyRetired()).toEqual([])
  })
})
