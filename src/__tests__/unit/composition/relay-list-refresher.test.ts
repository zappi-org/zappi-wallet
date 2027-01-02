import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RelayListRefresher } from '@/composition/relay-list-refresher'
import { SETTINGS_SYNC_DELAY_MS } from '@/composition/settings-sync'

const wait = () => vi.advanceTimersByTimeAsync(SETTINGS_SYNC_DELAY_MS)
const memoryStore = (initial: string | null = null) => {
  let value = initial
  return { get: () => value, set: (v: string) => { value = v }, peek: () => value }
}

function setup(over: { relays?: string[]; stored?: string | null; pubkey?: string | null } = {}) {
  let relays = over.relays ?? ['wss://a.test', 'wss://b.test']
  let onChange: () => void = () => {}
  const publishAll = vi.fn().mockResolvedValue(undefined)
  const sent = memoryStore(over.stored ?? null)
  const refresher = new RelayListRefresher(
    { publishAll },
    () => (over.pubkey === undefined ? 'pk' : over.pubkey),
    () => relays,
    (cb) => { onChange = cb; return () => {} },
    sent,
  )
  return { refresher, publishAll, sent, change: (next: string[]) => { relays = next; onChange() } }
}

describe('RelayListRefresher', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('sends the lists on the very first start, since nobody has them yet', async () => {
    const { refresher, publishAll, sent } = setup()

    refresher.start()
    await wait()

    expect(publishAll).toHaveBeenCalledExactlyOnceWith('pk', [], ['wss://a.test', 'wss://b.test'])
    expect(sent.peek()).not.toBeNull()
  })

  it('sends nothing when only the order changes', async () => {
    const s = setup()
    s.refresher.start()
    await wait()
    s.publishAll.mockClear()

    s.change(['wss://b.test', 'wss://a.test'])
    await wait()

    expect(s.publishAll).not.toHaveBeenCalled()
  })

  it('sends the new set after a change, once for several changes in a row', async () => {
    const s = setup()
    s.refresher.start()
    await wait()
    s.publishAll.mockClear()

    s.change(['wss://a.test'])
    s.change(['wss://a.test', 'wss://c.test'])
    await wait()

    expect(s.publishAll).toHaveBeenCalledExactlyOnceWith('pk', [], ['wss://a.test', 'wss://c.test'])
  })

  it('does not record a send that had no key, so the next start tries again', async () => {
    const { refresher, publishAll, sent } = setup({ pubkey: null })

    refresher.start()
    await wait()

    expect(publishAll).not.toHaveBeenCalled()
    expect(sent.peek()).toBeNull()
  })
})
