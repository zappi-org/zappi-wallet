import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MintBackupRefresher } from '@/composition/mint-backup-refresher'
import { SETTINGS_SYNC_DELAY_MS, SETTINGS_SYNC_RETRY_MS } from '@/composition/settings-sync'
import type { MintBackupError } from '@/core/ports/driven/mint-backup-store.port'
import type { Result } from '@/core/domain/result'

const wait = () => vi.advanceTimersByTimeAsync(SETTINGS_SYNC_DELAY_MS)
const memoryStore = (initial: string | null = null) => {
  let value = initial
  return { get: () => value, set: (v: string) => { value = v }, peek: () => value }
}
type Save = (mints: string[]) => Promise<Result<void, MintBackupError>>

function setup(over: { mints?: string[]; stored?: string | null; save?: ReturnType<typeof saveMock>; onStored?: () => Promise<void> } = {}) {
  let mints = over.mints ?? ['https://a.example', 'https://b.example']
  let onChange: () => void = () => {}
  const off = vi.fn()
  const save = over.save ?? saveMock()
  const sent = memoryStore(over.stored ?? null)
  const refresher = new MintBackupRefresher({ save }, () => mints, (cb) => { onChange = cb; return off }, sent, over.onStored)
  return { refresher, save, sent, off, change: (next: string[]) => { mints = next; onChange() } }
}
function saveMock() {
  return vi.fn<Save>().mockResolvedValue({ ok: true, value: undefined })
}

describe('MintBackupRefresher', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('saves the list on the very first start, since nobody has backed it up yet', async () => {
    const { refresher, save, sent } = setup()

    refresher.start()
    await wait()

    expect(save).toHaveBeenCalledExactlyOnceWith(['https://a.example', 'https://b.example'])
    expect(sent.peek()).not.toBeNull()
  })

  it('saves nothing at a later start when the list is the one already saved', async () => {
    const first = setup()
    first.refresher.start()
    await wait()
    await first.refresher.stop()
    first.save.mockClear()

    const again = new MintBackupRefresher({ save: first.save }, () => ['https://a.example', 'https://b.example'], () => vi.fn(), first.sent)
    again.start()
    await wait()

    expect(first.save).not.toHaveBeenCalled()
  })

  it('saves again after a mint is added, removed or moved', async () => {
    const { refresher, save, change } = setup()
    refresher.start()
    await wait()
    save.mockClear()

    change(['https://a.example', 'https://b.example', 'https://c.example'])
    await wait()
    change(['https://c.example', 'https://a.example', 'https://b.example'])
    await wait()
    change(['https://a.example'])
    await wait()

    expect(save).toHaveBeenCalledTimes(3)
    expect(save).toHaveBeenLastCalledWith(['https://a.example'])
  })

  it('saves one list for several changes in a row', async () => {
    const { refresher, save, change } = setup()
    refresher.start()
    await wait()
    save.mockClear()

    change(['https://c.example'])
    change(['https://d.example'])
    await wait()

    expect(save).toHaveBeenCalledExactlyOnceWith(['https://d.example'])
  })

  it('saves a change made just before the app closed, the next time it starts', async () => {
    const { refresher, save, sent, change } = setup()
    refresher.start()
    await wait()
    change(['https://c.example'])
    await refresher.stop() // closed inside the quiet wait
    save.mockClear()

    const next = new MintBackupRefresher({ save }, () => ['https://c.example'], () => vi.fn(), sent)
    next.start()
    await wait()

    expect(save).toHaveBeenCalledExactlyOnceWith(['https://c.example'])
  })

  it.each<[string, MintBackupError]>([['the wallet is locked', 'locked'], ['there is no mint', 'empty'], ['no relay takes it', 'unavailable']])(
    'does not record a save that did not happen because %s, so the next start tries again',
    async (_name, error) => {
      const save = saveMock().mockResolvedValue({ ok: false, error })
      const { refresher, sent } = setup({ save })

      refresher.start()
      await wait()

      expect(save).toHaveBeenCalledOnce()
      expect(sent.peek()).toBeNull()
    },
  )

  it('does not record a save that threw, and carries on', async () => {
    const save = saveMock().mockRejectedValue(new Error('boom'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { refresher, sent } = setup({ save })

    refresher.start()

    await expect(wait()).resolves.not.toThrow()
    expect(sent.peek()).toBeNull()
  })

  it('saves nothing after it is stopped, even a save it was waiting to make, and stops listening', async () => {
    const { refresher, save, off } = setup() // nothing saved yet: the first save is waiting
    refresher.start()

    await refresher.stop()
    await wait()

    expect(save).not.toHaveBeenCalled()
    expect(off).toHaveBeenCalledOnce()
  })

  describe('what follows a stored copy', () => {
    it('runs after each save that stored the list', async () => {
      const onStored = vi.fn().mockResolvedValue(undefined)
      const { refresher, change } = setup({ onStored })
      refresher.start()
      await wait()
      change(['https://c.example'])
      await wait()

      expect(onStored).toHaveBeenCalledTimes(2)
    })

    it('runs after the save, not before it', async () => {
      const order: string[] = []
      const save = saveMock().mockImplementation(async () => { order.push('save'); return { ok: true, value: undefined } })
      const { refresher } = setup({ save, onStored: async () => { order.push('stored') } })

      refresher.start()
      await wait()

      expect(order).toEqual(['save', 'stored'])
    })

    it.each<[string, MintBackupError]>([['locked', 'locked'], ['empty', 'empty'], ['unavailable', 'unavailable']])(
      'does not run when the save did not store the list (%s)',
      async (_name, error) => {
        const onStored = vi.fn().mockResolvedValue(undefined)
        const save = saveMock().mockResolvedValue({ ok: false, error })
        const { refresher } = setup({ save, onStored })

        refresher.start()
        await wait()

        expect(onStored).not.toHaveBeenCalled()
      },
    )

    it('does not run at a start where the list changed since it was saved, but after that list is saved', async () => {
      const onStored = vi.fn().mockResolvedValue(undefined)
      const { refresher, save } = setup({ onStored, stored: '["https://old.example"]' })

      refresher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(onStored).not.toHaveBeenCalled()
      await wait()

      expect(save).toHaveBeenCalledOnce()
      expect(onStored).toHaveBeenCalledOnce()
    })

    it('runs at a start that finds a list saved earlier, even though nothing needs saving', async () => {
      const onStored = vi.fn().mockResolvedValue(undefined)
      const { refresher, save } = setup({ onStored, stored: '["https://a.example","https://b.example"]' })

      refresher.start()
      await vi.advanceTimersByTimeAsync(0)

      expect(onStored).toHaveBeenCalledTimes(1)
      expect(save).not.toHaveBeenCalled()
    })

    it('does not run at the very first start, before anything is stored', async () => {
      const onStored = vi.fn().mockResolvedValue(undefined)
      const { refresher } = setup({ onStored })

      refresher.start()
      await vi.advanceTimersByTimeAsync(0)

      expect(onStored).not.toHaveBeenCalled()
    })
  })

  describe('when a save does not get through', () => {
    const later = () => vi.advanceTimersByTimeAsync(SETTINGS_SYNC_RETRY_MS)

    it('tries again a minute later, as when the relays were not connected yet, and records it once it works', async () => {
      const save = saveMock().mockResolvedValueOnce({ ok: false, error: 'unavailable' })
      const { refresher, sent } = setup({ save })

      refresher.start()
      await wait()
      expect(save).toHaveBeenCalledTimes(1)
      expect(sent.peek()).toBeNull()
      await later()

      expect(save).toHaveBeenCalledTimes(2)
      expect(sent.peek()).not.toBeNull()
    })

    it('gives up after two more tries, leaving the next start or change to try again', async () => {
      const save = saveMock().mockResolvedValue({ ok: false, error: 'unavailable' })
      const { refresher, sent } = setup({ save })

      refresher.start()
      await wait()
      await later()
      await later()
      await later()
      await later()

      expect(save).toHaveBeenCalledTimes(3)
      expect(sent.peek()).toBeNull()
    })

    it('starts counting again for a new change', async () => {
      const save = saveMock().mockResolvedValue({ ok: false, error: 'unavailable' })
      const { refresher, change } = setup({ save })
      refresher.start()
      await wait()
      await later()
      await later()
      save.mockClear()

      change(['https://z.example'])
      await wait()
      await later()
      await later()

      expect(save).toHaveBeenCalledTimes(3)
    })

    it('does not try again once it is stopped', async () => {
      const save = saveMock().mockResolvedValue({ ok: false, error: 'unavailable' })
      const { refresher } = setup({ save })
      refresher.start()
      await wait()

      await refresher.stop()
      await later()

      expect(save).toHaveBeenCalledTimes(1)
    })

    it('does not try again when it was stopped while the failing save was still in flight', async () => {
      let fail!: () => void
      const save = saveMock().mockReturnValueOnce(new Promise((r) => { fail = () => r({ ok: false, error: 'unavailable' }) }))
      const { refresher } = setup({ save })
      refresher.start()
      await wait() // the save is now out and has not answered

      const stopping = refresher.stop()
      fail()
      await stopping
      await later()

      expect(save).toHaveBeenCalledTimes(1)
    })

    it('does not try again for a list that a newer change has already replaced and saved', async () => {
      const save = saveMock().mockResolvedValueOnce({ ok: false, error: 'unavailable' })
      const { refresher, change } = setup({ save })
      refresher.start()
      await wait()

      change(['https://z.example'])
      await wait()
      save.mockClear()
      await later()

      expect(save).not.toHaveBeenCalled()
    })
  })
})
