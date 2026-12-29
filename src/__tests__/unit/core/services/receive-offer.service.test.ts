import { describe, it, expect, vi } from 'vitest'
import { ReceiveOfferService } from '@/core/services/receive-offer.service'
import type { ReceiveOffer } from '@/core/domain/receive-offer'

function setup() {
  const store = new Map<string, ReceiveOffer>()
  const repo = {
    save: vi.fn(async (o: ReceiveOffer) => { store.set(o.id, o) }),
    getById: vi.fn(async (id: string) => store.get(id) ?? null),
    findByRef: vi.fn(),
    listActive: vi.fn(async (a?: string) => [...store.values()].filter((o) => o.status === 'active' && (!a || o.accountId === a))),
  }
  let n = 0
  const issuer = { issue: vi.fn(async () => ({ encoded: `lno1${++n}`, ref: `q${n}` })) }
  let id = 0
  const svc = new ReceiveOfferService(repo, issuer, () => `id${++id}`, () => 1000)
  return { svc, repo, issuer }
}

describe('ReceiveOfferService', () => {
  it('reuses the offer for the same mint and description', async () => {
    const { svc, issuer } = setup()
    const a = await svc.getOrCreate('m')
    const b = await svc.getOrCreate('m', '  ')
    expect(b.id).toBe(a.id)
    expect(issuer.issue).toHaveBeenCalledTimes(1)
  })
  it('mints a new offer when the description changes', async () => {
    const { svc, issuer } = setup()
    const a = await svc.getOrCreate('m')
    const b = await svc.getOrCreate('m', 'coffee')
    expect(b.id).not.toBe(a.id)
    expect(issuer.issue).toHaveBeenCalledTimes(2)
  })
  it('concurrent requests share one issue call', async () => {
    const { svc, issuer } = setup()
    const [a, b] = await Promise.all([svc.getOrCreate('m'), svc.getOrCreate('m')])
    expect(a.id).toBe(b.id)
    expect(issuer.issue).toHaveBeenCalledTimes(1)
  })
  it('does not reuse a retired offer', async () => {
    const { svc, issuer } = setup()
    const a = await svc.getOrCreate('m')
    await svc.retire(a.id)
    const b = await svc.getOrCreate('m')
    expect(b.id).not.toBe(a.id)
    expect(issuer.issue).toHaveBeenCalledTimes(2)
  })
})
