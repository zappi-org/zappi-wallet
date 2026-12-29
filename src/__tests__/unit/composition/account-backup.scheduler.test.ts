import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountBackupScheduler, BACKUP_RETRY_MS } from '@/composition/account-backup.scheduler'
import { createEventBus } from '@/core/events/event-bus'
import { Err, Ok } from '@/core/domain/result'
import type { AccountBackupUseCase } from '@/core/ports/driving/account-backup.usecase'

const DELAY = 30_000

function setup(afterSave?: () => Promise<unknown>) {
  const bus = createEventBus()
  const backupNow = vi.fn(async () => Ok(undefined) as ReturnType<AccountBackupUseCase['backupNow']> extends Promise<infer R> ? R : never)
  const backup = { backupNow, restore: vi.fn(), restoreFrom: vi.fn() } as unknown as AccountBackupUseCase
  const scheduler = new AccountBackupScheduler(backup, bus, DELAY, afterSave)
  return { bus, backupNow, scheduler }
}
const changed = (bus: ReturnType<typeof createEventBus>, type: 'contacts:changed' | 'relations:changed' = 'contacts:changed') =>
  bus.emit({ type, payload: {} })

describe('AccountBackupScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('saves once after starting, so a user who already has contacts gets a first backup', async () => {
    const { scheduler, backupNow } = setup()

    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY - 1)
    expect(backupNow).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(backupNow).toHaveBeenCalledTimes(1)
  })

  it('waits for a quiet moment: each change pushes the save back', async () => {
    const { scheduler, bus, backupNow } = setup()
    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY) // the start-up save
    backupNow.mockClear()

    changed(bus)
    await vi.advanceTimersByTimeAsync(20_000)
    changed(bus)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(backupNow).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10_000)

    expect(backupNow).toHaveBeenCalledTimes(1)
  })

  it('a relation change saves too', async () => {
    const { scheduler, bus, backupNow } = setup()
    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY)
    backupNow.mockClear()

    changed(bus, 'relations:changed')
    await vi.advanceTimersByTimeAsync(DELAY)

    expect(backupNow).toHaveBeenCalledTimes(1)
  })

  it('going to the background saves at once when a save is waiting, and only once', async () => {
    const { scheduler, bus, backupNow } = setup()
    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY)
    backupNow.mockClear()
    changed(bus)

    await scheduler.flush()
    await vi.advanceTimersByTimeAsync(DELAY * 2)

    expect(backupNow).toHaveBeenCalledTimes(1)
  })

  it('going to the background with nothing waiting does not save', async () => {
    const { scheduler, backupNow } = setup()
    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY)
    backupNow.mockClear()

    await scheduler.flush()

    expect(backupNow).not.toHaveBeenCalled()
  })

  it('stop cancels a waiting save and stops listening', async () => {
    const { scheduler, bus, backupNow } = setup()
    scheduler.start()
    changed(bus)

    scheduler.stop()
    changed(bus)
    await vi.advanceTimersByTimeAsync(DELAY * 2)

    expect(backupNow).not.toHaveBeenCalled()
  })

  it('starting twice does not save twice', async () => {
    const { scheduler, backupNow } = setup()

    scheduler.start()
    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY)

    expect(backupNow).toHaveBeenCalledTimes(1)
  })

  it('a refused or failed save is logged without contact data and does not stop later saves', async () => {
    const { scheduler, bus, backupNow } = setup()
    backupNow.mockResolvedValueOnce(Err('unavailable') as never).mockRejectedValueOnce(new Error('Alice npub1secret'))
    const warn = vi.spyOn(console, 'warn')
    scheduler.start()

    await vi.advanceTimersByTimeAsync(DELAY)
    changed(bus)
    await vi.advanceTimersByTimeAsync(DELAY)
    changed(bus)
    await vi.advanceTimersByTimeAsync(DELAY)

    expect(backupNow).toHaveBeenCalledTimes(3)
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/Alice|npub1secret/)
  })

  it('tries again by itself when the relays could not be reached, with no new change', async () => {
    const { scheduler, backupNow } = setup()
    backupNow.mockResolvedValueOnce(Err('unavailable') as never)
    scheduler.start()

    await vi.advanceTimersByTimeAsync(DELAY)
    expect(backupNow).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(BACKUP_RETRY_MS - 1)
    expect(backupNow).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)

    expect(backupNow).toHaveBeenCalledTimes(2)
  })

  it('also tries again after a save that threw, and keeps trying until one works', async () => {
    const { scheduler, backupNow } = setup()
    backupNow.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(Err('incomplete') as never)
    scheduler.start()

    await vi.advanceTimersByTimeAsync(DELAY + BACKUP_RETRY_MS * 3)

    expect(backupNow).toHaveBeenCalledTimes(3)
  })

  it('does not retry what a retry cannot fix', async () => {
    const { scheduler, backupNow } = setup()
    backupNow.mockResolvedValueOnce(Err('locked') as never)
    scheduler.start()

    await vi.advanceTimersByTimeAsync(DELAY + BACKUP_RETRY_MS * 3)

    expect(backupNow).toHaveBeenCalledTimes(1)
  })

  it('a save waiting to retry goes at once when the app goes to the background', async () => {
    const { scheduler, backupNow } = setup()
    backupNow.mockResolvedValueOnce(Err('unavailable') as never)
    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY)

    await scheduler.flush()

    expect(backupNow).toHaveBeenCalledTimes(2)
  })

  it('stop cancels a waiting retry', async () => {
    const { scheduler, backupNow } = setup()
    backupNow.mockResolvedValueOnce(Err('unavailable') as never)
    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY)

    await scheduler.stop()
    await vi.advanceTimersByTimeAsync(BACKUP_RETRY_MS * 2)

    expect(backupNow).toHaveBeenCalledTimes(1)
  })

  it('stop waits for a save that already started, and nothing starts after it', async () => {
    const { scheduler, bus, backupNow } = setup()
    let finish!: () => void
    backupNow.mockImplementationOnce(() => new Promise((r) => { finish = () => r(Err('unavailable') as never) }))
    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY)
    let stopped = false
    const stopping = scheduler.stop().then(() => { stopped = true })

    await vi.advanceTimersByTimeAsync(0)
    expect(stopped).toBe(false)
    finish()
    await stopping
    expect(stopped).toBe(true)

    changed(bus)
    await scheduler.flush()
    await vi.advanceTimersByTimeAsync(BACKUP_RETRY_MS * 2)
    expect(backupNow).toHaveBeenCalledTimes(1)
  })

  it('runs the follow-up after a save that worked, so friends the backup brought can be asked for their cards', async () => {
    const afterSave = vi.fn().mockResolvedValue(0)
    const { scheduler } = setup(afterSave)

    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY)

    expect(afterSave).toHaveBeenCalledTimes(1)
  })

  it('skips the follow-up when the save did not work', async () => {
    const afterSave = vi.fn().mockResolvedValue(0)
    const { scheduler, backupNow } = setup(afterSave)
    backupNow.mockResolvedValue(Err('invalid'))

    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY)

    expect(afterSave).not.toHaveBeenCalled()
  })

  it('keeps saving when the follow-up fails', async () => {
    const afterSave = vi.fn().mockRejectedValue(new Error('relays down'))
    const { scheduler, bus, backupNow } = setup(afterSave)
    scheduler.start()
    await vi.advanceTimersByTimeAsync(DELAY)
    backupNow.mockClear()

    changed(bus)
    await vi.advanceTimersByTimeAsync(DELAY)

    expect(backupNow).toHaveBeenCalledTimes(1)
  })
})
