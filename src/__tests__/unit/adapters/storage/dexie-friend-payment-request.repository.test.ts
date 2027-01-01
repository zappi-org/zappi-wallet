import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { resetDatabase } from '@/adapters/storage/dexie/schema'
import { DexieFriendPaymentRequestRepository } from '@/adapters/storage/dexie/dexie-friend-payment-request.repository'
import type { IncomingPaymentRequest } from '@/core/domain/friend-payment-request'

const request = (id: string, over: Partial<IncomingPaymentRequest> = {}): IncomingPaymentRequest => ({
  id, requestId: id.split(':')[1], from: id.split(':')[0], creq: 'creqA', amount: 10, unit: 'sat', mints: [],
  sentAt: 1, receivedAt: 1, expiresAt: 1000, status: 'pending', ...over,
})

describe('DexieFriendPaymentRequestRepository', () => {
  beforeEach(async () => { await resetDatabase() })
  afterEach(async () => { await resetDatabase() })

  it('keeps a request once and reads it back', async () => {
    const repo = new DexieFriendPaymentRequestRepository()

    expect(await repo.addIfNew(request('a:1'))).toBe(true)
    expect(await repo.addIfNew(request('a:1', { amount: 999 }))).toBe(false)

    expect((await repo.get('a:1'))?.amount).toBe(10)
    expect(await repo.get('a:2')).toBeNull()
  })

  it('lists by status, newest first', async () => {
    const repo = new DexieFriendPaymentRequestRepository()
    await repo.addIfNew(request('a:1', { receivedAt: 1 }))
    await repo.addIfNew(request('a:2', { receivedAt: 3 }))
    await repo.addIfNew(request('a:3', { receivedAt: 2, status: 'paid' }))

    expect((await repo.listByStatus('pending')).map((r) => r.id)).toEqual(['a:2', 'a:1'])
    expect((await repo.listByStatus('paid')).map((r) => r.id)).toEqual(['a:3'])
  })

  it('settles a pending request once, and only from pending', async () => {
    const repo = new DexieFriendPaymentRequestRepository()
    await repo.addIfNew(request('a:1'))

    expect(await repo.settle('a:1', 'paid')).toBe(true)
    expect(await repo.settle('a:1', 'declined')).toBe(false)
    expect(await repo.settle('a:none', 'paid')).toBe(false)
    expect((await repo.get('a:1'))?.status).toBe('paid')
  })

  it('brings back a declined request, and only a declined one', async () => {
    const repo = new DexieFriendPaymentRequestRepository()
    await repo.addIfNew(request('a:1'))
    await repo.addIfNew(request('a:2'))
    await repo.settle('a:1', 'declined')
    await repo.settle('a:2', 'paid')

    expect(await repo.reopen('a:1')).toBe(true)
    expect((await repo.get('a:1'))?.status).toBe('pending')
    expect(await repo.reopen('a:1')).toBe(false)
    expect(await repo.reopen('a:2')).toBe(false)
    expect(await repo.reopen('a:none')).toBe(false)
  })

  it('two answers at once settle it only once', async () => {
    const repo = new DexieFriendPaymentRequestRepository()
    await repo.addIfNew(request('a:1'))

    const results = await Promise.all([repo.settle('a:1', 'paid'), repo.settle('a:1', 'declined')])

    expect(results.filter(Boolean)).toHaveLength(1)
  })
})
