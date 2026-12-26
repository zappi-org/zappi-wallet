import { beforeEach, describe, expect, it } from 'vitest'
import { RecoveryStoreAdapter } from '@/adapters/storage/recovery-store.adapter'
import { resetDatabase } from '@/adapters/storage/dexie/schema'

describe('RecoveryStoreAdapter.isProcessed', () => {
  beforeEach(async () => {
    await resetDatabase()
  })

  it('counts every recorded result as processed except seen', async () => {
    const store = new RecoveryStoreAdapter()
    for (const result of ['success', 'failed', 'skipped', 'pending', 'seen'] as const) {
      await store.markProcessed({ externalId: `e-${result}`, processedAt: 1, result })
    }

    await expect(store.isProcessed('e-success')).resolves.toBe(true)
    await expect(store.isProcessed('e-failed')).resolves.toBe(true)
    await expect(store.isProcessed('e-skipped')).resolves.toBe(true)
    await expect(store.isProcessed('e-pending')).resolves.toBe(true)
    await expect(store.isProcessed('e-seen')).resolves.toBe(false)
    await expect(store.isProcessed('e-unknown')).resolves.toBe(false)
  })
})

describe('seen then processed', () => {
  beforeEach(async () => {
    await resetDatabase()
  })

  it('a later result overwrites the seen row (one row, now processed)', async () => {
    const store = new RecoveryStoreAdapter()
    await store.markProcessed({ externalId: 'e1', processedAt: 1, result: 'seen' })
    await expect(store.isProcessed('e1')).resolves.toBe(false)

    await store.markProcessed({ externalId: 'e1', processedAt: 2, result: 'success' })
    await expect(store.isProcessed('e1')).resolves.toBe(true)
  })
})
