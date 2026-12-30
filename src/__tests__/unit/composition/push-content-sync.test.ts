import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { derivePublicKey } from '@/adapters/nostr/internal/nostr-crypto'
import { PUSH_CONTENT_SYNC_DELAY_MS, PushContentSync, type PushContentSyncDeps } from '@/composition/push-content-sync'
import type { Contact } from '@/core/domain/contact'
import type { Relation } from '@/core/domain/relation'
import { nip19 } from 'nostr-tools'

const hex = (n: number) => n.toString(16).padStart(64, '0')
const pubOf = (n: number) => derivePublicKey(hex(n))
const contact = (name: string, values: { type: 'npub' | 'nprofile' | 'nip05'; value: string }[]): Contact => ({
  id: name, name, createdAt: 1, updatedAt: 1, version: 1, changeId: 'a'.repeat(32),
  addresses: values.map((v, i) => ({ id: String(i), ...v })),
})
const relation = (pubkey: string, state: Relation['state']): Relation => ({ pubkey, state, version: 1, changeId: 'b'.repeat(32), closedAt: 0, source: 'local' })
const key = (n: number) => ({ privateKeyHex: hex(n), publicKeyHex: pubOf(n) })

type Flags = { pushNotificationsEnabled?: boolean; pushShowContent?: boolean; unitDisplay?: 'bip177' | 'sats' }

function setup(over: Omit<Partial<PushContentSyncDeps>, 'settings'> & { settings?: Flags } = {}) {
  let settings = over.settings ?? { pushNotificationsEnabled: true, pushShowContent: true }
  let onChange: () => void = () => {}
  const stopListening = vi.fn()
  const notifyDiscard = vi.fn()
  const store = { save: vi.fn(async () => {}), clear: vi.fn(async () => {}) }
  const deps: PushContentSyncDeps = {
    settings: () => settings,
    keys: over.keys ?? { notifyCurrent: () => key(1), notifyDiscard },
    relation: over.relation ?? { list: async () => [] },
    contacts: over.contacts ?? { list: async () => [] },
    store: over.store ?? store,
    listen: (cb) => { onChange = cb; return stopListening },
  }
  const sync = new PushContentSync(deps)
  return {
    sync, store, stopListening, notifyDiscard,
    change: () => onChange(),
    set: (next: typeof settings) => { settings = next; onChange() },
  }
}
const settle = () => vi.advanceTimersByTimeAsync(PUSH_CONTENT_SYNC_DELAY_MS)

describe('PushContentSync', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('writes the keys and the friends when content is on, newest key first', async () => {
    const alice = pubOf(11)
    const { sync, store } = setup({
      relation: { list: async () => [relation(alice, 'friend')] },
      contacts: { list: async () => [contact('Alice', [{ type: 'npub', value: nip19.npubEncode(alice) }])] },
    })
    sync.start()
    await settle()

    expect(store.save).toHaveBeenCalledWith({ secrets: [hex(1)], friends: [{ pub: alice, name: 'Alice' }], unit: 'bip177' })
    expect(store.clear).not.toHaveBeenCalled()
  })

  it('names a friend by an npub or an nprofile address, and leaves the name empty when no contact has one', async () => {
    const [a, b, c] = [pubOf(11), pubOf(12), pubOf(13)]
    const { sync, store } = setup({
      relation: { list: async () => [relation(a, 'friend'), relation(b, 'friend'), relation(c, 'friend')] },
      contacts: { list: async () => [
        contact('Alice', [{ type: 'nip05', value: 'alice@example.com' }, { type: 'npub', value: nip19.npubEncode(a) }]),
        contact('Bob', [{ type: 'nprofile', value: nip19.nprofileEncode({ pubkey: b, relays: [] }) }]),
      ] },
    })
    sync.start()
    await settle()

    expect(store.save).toHaveBeenCalledWith(expect.objectContaining({
      friends: [{ pub: a, name: 'Alice' }, { pub: b, name: 'Bob' }, { pub: c, name: null }],
    }))
  })

  it('writes only friends: not a request, someone I blocked or someone I asked', async () => {
    const [f, i, o, b, n] = [pubOf(11), pubOf(12), pubOf(13), pubOf(14), pubOf(15)]
    const { sync, store } = setup({
      relation: { list: async () => [relation(f, 'friend'), relation(i, 'incoming'), relation(o, 'outgoing'), relation(b, 'blocked'), relation(n, 'none')] },
    })
    sync.start()
    await settle()

    expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ friends: [{ pub: f, name: null }] }))
  })

  it.each([
    ['content is off', { pushNotificationsEnabled: true, pushShowContent: false }],
    ['push is off', { pushNotificationsEnabled: false, pushShowContent: true }],
    ['neither is set', {}],
  ])('clears what it wrote when %s', async (_name, settings) => {
    const { sync, store } = setup({ settings })
    sync.start()
    await settle()

    expect(store.clear).toHaveBeenCalledTimes(1)
    expect(store.save).not.toHaveBeenCalled()
  })

  it('does not make turning content off wait for the delay', async () => {
    const { sync, store, notifyDiscard, set } = setup()
    sync.start()
    await settle()
    set({ pushNotificationsEnabled: true, pushShowContent: false })
    await vi.advanceTimersByTimeAsync(0)

    expect(notifyDiscard).toHaveBeenCalledTimes(1)
    expect(store.clear).toHaveBeenCalledTimes(1)
  })

  it('throws the notify key away when content is off, and keeps it while content is on', async () => {
    const off = setup({ settings: { pushNotificationsEnabled: true, pushShowContent: false } })
    off.sync.start()
    await settle()
    expect(off.notifyDiscard).toHaveBeenCalledTimes(1)

    const on = setup()
    on.sync.start()
    await settle()
    expect(on.notifyDiscard).not.toHaveBeenCalled()
  })

  it('writes again when the setting, a name or the friends change, and clears when content is turned off', async () => {
    const { sync, store, change, set } = setup({ settings: { pushNotificationsEnabled: true, pushShowContent: false } })
    sync.start()
    await settle()
    expect(store.clear).toHaveBeenCalledTimes(1)

    set({ pushNotificationsEnabled: true, pushShowContent: true })
    await settle()
    expect(store.save).toHaveBeenCalledTimes(1)

    change()
    await settle()
    expect(store.save).toHaveBeenCalledTimes(2)

    set({ pushNotificationsEnabled: true, pushShowContent: false })
    await settle()
    expect(store.clear).toHaveBeenCalledTimes(2)
  })

  it('writes once for a run of changes', async () => {
    const { sync, store, change } = setup()
    sync.start()
    for (let i = 0; i < 5; i++) {
      change()
      await vi.advanceTimersByTimeAsync(PUSH_CONTENT_SYNC_DELAY_MS / 5)
    }
    await settle()

    expect(store.save).toHaveBeenCalledTimes(1)
  })

  it('keeps going after a write fails, and does not throw', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const save = vi.fn().mockRejectedValueOnce(new Error('quota')).mockResolvedValue(undefined)
    const { sync, change } = setup({ store: { save, clear: vi.fn(async () => {}) } })
    sync.start()
    await settle()
    change()
    await settle()

    expect(save).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('stops listening, and writes a change that was still waiting instead of dropping it', async () => {
    const { sync, store, stopListening, change } = setup()
    sync.start()
    change()
    await sync.stop()

    expect(stopListening).toHaveBeenCalledTimes(1)
    expect(store.save).toHaveBeenCalledTimes(1)
    await settle()
    expect(store.save).toHaveBeenCalledTimes(1)
  })

  it('does not lose turning content off to a stop that comes right after', async () => {
    const { sync, store, set } = setup()
    sync.start()
    await settle()
    store.save.mockClear()
    set({ pushNotificationsEnabled: true, pushShowContent: false })
    await sync.stop()

    expect(store.clear).toHaveBeenCalledTimes(1)
    expect(store.save).not.toHaveBeenCalled()
  })

  it('writes nothing on stop when nothing was waiting', async () => {
    const { sync, store } = setup()
    sync.start()
    await settle()
    store.save.mockClear()
    await sync.stop()
    expect(store.save).not.toHaveBeenCalled()
    expect(store.clear).not.toHaveBeenCalled()
  })

  it('starts only once', async () => {
    const listen = vi.fn(() => () => {})
    const { store } = setup()
    const sync = new PushContentSync({
      settings: () => ({ pushNotificationsEnabled: true, pushShowContent: true }),
      keys: { notifyCurrent: () => key(1), notifyDiscard: () => {} },
      relation: { list: async () => [] }, contacts: { list: async () => [] }, store, listen,
    })
    sync.start()
    sync.start()
    await settle()

    expect(listen).toHaveBeenCalledTimes(1)
    expect(store.save).toHaveBeenCalledTimes(1)
  })

  it('keeps the unit the user chose, and writes again when they change it', async () => {
    const { sync, store, set } = setup({ settings: { pushNotificationsEnabled: true, pushShowContent: true, unitDisplay: 'sats' } })
    sync.start()
    await settle()
    expect(store.save).toHaveBeenLastCalledWith(expect.objectContaining({ unit: 'sats' }))

    set({ pushNotificationsEnabled: true, pushShowContent: true, unitDisplay: 'bip177' })
    await settle()
    expect(store.save).toHaveBeenCalledTimes(2)
    expect(store.save).toHaveBeenLastCalledWith(expect.objectContaining({ unit: 'bip177' }))
  })
})
