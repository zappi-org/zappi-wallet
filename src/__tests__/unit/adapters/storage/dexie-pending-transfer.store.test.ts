import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { DexiePendingTransferStore } from '@/adapters/storage/dexie/dexie-pending-transfer-store'
import { resetDatabase } from '@/adapters/storage/dexie/schema'
import { createPendingTransfer } from '@/core/domain/pending-transfer'

describe('DexiePendingTransferStore attempts', () => {
  let store: DexiePendingTransferStore
  const base = createPendingTransfer({
    id: 't1',
    txId: 'tx-1',
    direction: 'incoming',
    finality: 'deferred',
    onExpiry: 'expire',
    transportRef: { protocol: 'cashu' },
    now: 1000,
  })

  beforeEach(async () => {
    await resetDatabase()
    store = new DexiePendingTransferStore()
  })

  afterEach(async () => {
    await resetDatabase()
  })

  it('keeps attempts through create, update and get', async () => {
    await store.create(base)
    expect((await store.get('t1'))?.attempts).toBeUndefined()

    await store.update('t1', { ...base, attempts: 3 })

    expect((await store.get('t1'))?.attempts).toBe(3)
  })
})
