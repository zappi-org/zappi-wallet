/**
 * DexieSettingsRepository — legacy autoLockTimeoutMinutes records migrate to the
 * autoLockEnabled boolean on load, and the stripped legacy key stays gone after a
 * save/load roundtrip.
 */
import { beforeEach, describe, it, expect } from 'vitest'
import { DexieSettingsRepository } from '@/adapters/storage/dexie/dexie-settings.repository'
import { resetDatabase, getDatabase, type SettingsRecord } from '@/adapters/storage/dexie/schema'
import type { WalletSettings } from '@/core/ports/driven/settings.repository.port'

describe('DexieSettingsRepository — autoLock setting migration', () => {
  let repo: DexieSettingsRepository

  beforeEach(async () => {
    await resetDatabase()
    repo = new DexieSettingsRepository()
  })

  it('migrates a legacy timeout record to autoLockEnabled: true and drops the old key', async () => {
    const base = await repo.getSettings()
    // Write a legacy-shaped record directly (an older build's on-disk state).
    const legacy = { ...base, autoLockTimeoutMinutes: 10 } as WalletSettings & { autoLockTimeoutMinutes: number }
    delete (legacy as Partial<WalletSettings>).autoLockEnabled
    await getDatabase().settings.put({ ...legacy, id: 'current' } as unknown as SettingsRecord)

    const loaded = await repo.getSettings()
    expect(loaded.autoLockEnabled).toBe(true)
    expect('autoLockTimeoutMinutes' in loaded).toBe(false)
  })

  it('defaults autoLockEnabled to true when no record is persisted', async () => {
    const loaded = await repo.getSettings()
    expect(loaded.autoLockEnabled).toBe(true)
  })

  it('preserves an explicit autoLockEnabled: false through save and load', async () => {
    const base = await repo.getSettings()
    await repo.saveSettings({ ...base, autoLockEnabled: false })

    const loaded = await repo.getSettings()
    expect(loaded.autoLockEnabled).toBe(false)
  })

  it('writes the migrated record back on load so the legacy key leaves the disk', async () => {
    const base = await repo.getSettings()
    await getDatabase().settings.put({ ...base, autoLockTimeoutMinutes: 15, id: 'current' } as unknown as SettingsRecord)

    await repo.getSettings()

    const raw = await getDatabase().settings.get('current')
    expect(raw && 'autoLockTimeoutMinutes' in raw).toBe(false)
    expect(raw && (raw as unknown as { autoLockEnabled: boolean }).autoLockEnabled).toBe(true)
  })
})

describe('DexieSettingsRepository — usageStats consent', () => {
  let repo: DexieSettingsRepository

  beforeEach(async () => {
    await resetDatabase()
    repo = new DexieSettingsRepository()
  })

  it('leaves usageStats undefined when never asked', async () => {
    expect((await repo.getSettings()).usageStats).toBeUndefined()
    const base = await repo.getSettings()
    await repo.saveSettings(base)
    expect((await repo.getSettings()).usageStats).toBeUndefined()
  })

  it.each([true, false])('round-trips usageStats: %s', async (value) => {
    const base = await repo.getSettings()
    await repo.saveSettings({ ...base, usageStats: value })
    expect((await repo.getSettings()).usageStats).toBe(value)
  })
})

describe('DexieSettingsRepository — push details default', () => {
  beforeEach(async () => {
    await resetDatabase()
  })

  it('shows push details for a wallet saved before the setting existed, and for a new one', async () => {
    const repo = new DexieSettingsRepository()
    expect((await repo.getSettings()).pushShowContent).toBe(true)

    const base = await repo.getSettings()
    const old = { ...base, pushNotificationsEnabled: true } as Partial<WalletSettings>
    delete old.pushShowContent
    await getDatabase().settings.put({ ...old, id: 'current' } as unknown as SettingsRecord)
    const loaded = await repo.getSettings()
    expect(loaded.pushNotificationsEnabled).toBe(true)
    expect(loaded.pushShowContent).toBe(true)
  })

  it('keeps a choice the user made', async () => {
    const repo = new DexieSettingsRepository()
    await repo.saveSettings({ ...(await repo.getSettings()), pushShowContent: false })
    expect((await repo.getSettings()).pushShowContent).toBe(false)
  })
})
