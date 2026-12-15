import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LocalNotifierAdapter,
  type LocalNotifierDeps,
} from '@/adapters/runtime/local-notifier.adapter'
import type { LocalNotification } from '@/core/ports/driven/local-notifier.port'

const note = (id: string): LocalNotification => ({ id, title: `t-${id}`, body: 'b', data: { payoutId: id } })

function setup(overrides: Partial<LocalNotifierDeps> & { triggers?: boolean } = {}) {
  const { triggers = false, ...rest } = overrides
  let clock = 1_000_000
  let stored: string | null = null
  const timers = new Map<number, { at: number; fn: () => void }>()
  let timerId = 0
  const shown: { title: string; tag: string; trigger?: number }[] = []
  const closed: string[] = []
  const deps: LocalNotifierDeps = {
    now: () => clock,
    setTimer: (fn, ms) => {
      timers.set(++timerId, { at: clock + ms, fn })
      return timerId
    },
    clearTimer: (id) => void timers.delete(id as number),
    browser: {
      permission: () => 'granted',
      requestPermission: async () => 'granted',
      supportsTriggers: () => triggers,
      show: async (title, options) => {
        shown.push({ title, tag: options.tag, trigger: options.showAt })
      },
      closeScheduled: async (tag) => void closed.push(tag),
    },
    ledger: { load: () => stored, save: (value) => void (stored = value) },
    ...rest,
  }
  return {
    adapter: new LocalNotifierAdapter(deps),
    shown,
    closed,
    timers,
    advance(ms: number) {
      clock += ms
      for (const [id, timer] of [...timers]) {
        if (timer.at <= clock) {
          timers.delete(id)
          timer.fn()
        }
      }
    },
    stored: () => stored,
  }
}

describe('LocalNotifierAdapter', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows nothing and reports false without permission', async () => {
    const { adapter, shown } = setup({
      browser: {
        permission: () => 'denied',
        requestPermission: async () => 'denied',
        supportsTriggers: () => false,
        show: async () => {},
        closeScheduled: async () => {},
      },
    })
    expect(await adapter.show(note('a'))).toBe(false)
    expect(await adapter.schedule(note('a'), 2_000_000)).toBe('unsupported')
    expect(shown).toEqual([])
  })

  it('shows now under a tag equal to the id', async () => {
    const { adapter, shown } = setup()
    expect(await adapter.show(note('a'))).toBe(true)
    expect(shown).toEqual([{ title: 't-a', tag: 'a', trigger: undefined }])
  })

  it('hands scheduling to the platform when it can fire while closed', async () => {
    const { adapter, shown, timers, stored } = setup({ triggers: true })
    expect(await adapter.schedule(note('a'), 1_060_000)).toBe('os')
    expect(shown).toEqual([{ title: 't-a', tag: 'a', trigger: 1_060_000 }])
    expect(timers.size).toBe(0)
    expect(JSON.parse(stored()!)).toEqual([])
  })

  it('falls back to an in-app timer and persists it', async () => {
    const { adapter, shown, advance, stored } = setup()
    expect(await adapter.schedule(note('a'), 1_060_000)).toBe('in-app')
    expect(shown).toEqual([])
    expect(JSON.parse(stored()!)).toHaveLength(1)
    advance(60_000)
    await Promise.resolve()
    expect(shown.map((s) => s.tag)).toEqual(['a'])
    expect(JSON.parse(stored()!)).toEqual([])
  })

  it('shows immediately when the time has already passed', async () => {
    const { adapter, shown } = setup()
    expect(await adapter.schedule(note('a'), 900_000)).toBe('in-app')
    expect(shown.map((s) => s.tag)).toEqual(['a'])
  })

  it('replaces an earlier schedule with the same id', async () => {
    const { adapter, shown, advance } = setup()
    await adapter.schedule(note('a'), 1_030_000)
    await adapter.schedule(note('a'), 1_090_000)
    advance(30_000)
    await Promise.resolve()
    expect(shown).toEqual([])
    advance(60_000)
    await Promise.resolve()
    expect(shown.map((s) => s.tag)).toEqual(['a'])
  })

  it('cancel clears the timer, the ledger and any platform-scheduled copy', async () => {
    const { adapter, shown, advance, stored, closed } = setup()
    await adapter.schedule(note('a'), 1_030_000)
    await adapter.cancel('a')
    advance(60_000)
    await Promise.resolve()
    expect(shown).toEqual([])
    expect(JSON.parse(stored()!)).toEqual([])
    expect(closed.at(-1)).toBe('a')
  })

  it('resume fires what came due while closed and re-arms the rest', async () => {
    const first = setup()
    await first.adapter.schedule(note('due'), 1_010_000)
    await first.adapter.schedule(note('later'), 1_500_000)
    const saved = first.stored()

    const second = setup({ ledger: { load: () => saved, save: () => {} } })
    second.advance(0)
    await second.adapter.resume()
    expect(second.shown).toEqual([])
    // the second app instance starts at the same fake clock; move past `due`
    second.advance(20_000)
    await second.adapter.resume()
    expect(second.shown.map((s) => s.tag)).toContain('due')
    expect(second.shown.map((s) => s.tag)).not.toContain('later')
  })

  it('ignores a corrupt ledger', async () => {
    const { adapter } = setup({ ledger: { load: () => '{not json', save: () => {} } })
    await expect(adapter.resume()).resolves.toBeUndefined()
  })
})
