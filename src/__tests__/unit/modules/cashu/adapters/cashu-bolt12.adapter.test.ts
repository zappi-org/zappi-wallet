import { describe, it, expect, vi, beforeEach } from 'vitest'
import { CashuBolt12Adapter, type Bolt12Backend } from '@/modules/cashu/adapters/cashu-bolt12.adapter'
import { sat } from '@/core/domain/amount'

const OFFER = 'lno1qgsqvgnwgcg35z6ee2h3yczraddm72xrfua9uve2rlrm9deu7xyfzrcgqyqs'
const MINT = 'https://mint.test'

function backend(): Bolt12Backend {
  return {
    prepareMeltBolt12: vi.fn().mockResolvedValue({
      operationId: 'op1', quoteId: 'q1', amount: 100, fee_reserve: 2, swap_fee: 1, unit: 'sat',
    }),
    executeMelt: vi.fn().mockResolvedValue({ state: 'finalized', preimage: 'pre', effectiveFee: 1 }),
    rollbackMelt: vi.fn().mockResolvedValue(undefined),
    checkMelt: vi.fn(),
    refreshMelt: vi.fn(),
    recoverPendingMelts: vi.fn().mockResolvedValue({ recovered: 0, failed: 0 }),
  } as unknown as Bolt12Backend
}

describe('CashuBolt12Adapter', () => {
  let b: Bolt12Backend
  let adapter: CashuBolt12Adapter
  beforeEach(() => { b = backend(); adapter = new CashuBolt12Adapter(b) })

  it('is a send-only bolt12 operator', () => {
    expect(adapter.protocol).toBe('bolt12')
    expect(adapter.capabilities.canReceive).toBe(false)
    expect(adapter.canRedeem(OFFER)).toBe(false)
  })

  it('prepare builds an outgoing bolt12-melt transfer', async () => {
    const t = await adapter.prepare({
      txId: 'tx1', accountId: MINT, amount: sat(100), recipient: OFFER,
    } as never)
    expect(b.prepareMeltBolt12).toHaveBeenCalledWith(MINT, OFFER, 100)
    expect(t.direction).toBe('outgoing')
    expect(t.transportRef).toMatchObject({ type: 'bolt12-melt', operationId: 'op1', request: OFFER, feeReserve: 2 })
  })

  it('does not treat a repeated offer as a duplicate: each prepare is a new transfer', async () => {
    const a = await adapter.prepare({ txId: 'a', accountId: MINT, amount: sat(1), recipient: OFFER } as never)
    const c = await adapter.prepare({ txId: 'b', accountId: MINT, amount: sat(1), recipient: OFFER } as never)
    expect(a.id).not.toBe(c.id)
    expect(b.prepareMeltBolt12).toHaveBeenCalledTimes(2)
  })

  it('execute settles on preimage and records the effective fee', async () => {
    const t = await adapter.prepare({ txId: 'tx1', accountId: MINT, amount: sat(100), recipient: OFFER } as never)
    const done = await adapter.execute(t)
    expect(done.phase).toBe('settled')
    expect(done.transportRef).toMatchObject({ preimage: 'pre', effectiveFee: 1 })
  })

  it('execute fails on rollback state', async () => {
    ;(b.executeMelt as ReturnType<typeof vi.fn>).mockResolvedValue({ state: 'rolled_back' })
    const t = await adapter.prepare({ txId: 'tx1', accountId: MINT, amount: sat(100), recipient: OFFER } as never)
    expect((await adapter.execute(t)).phase).toBe('failed')
  })

  it('estimateFee rolls the probe operation back', async () => {
    const r = await adapter.estimateFee({ accountId: MINT, amount: sat(100), destination: OFFER } as never)
    expect(r.protocol).toBe('bolt12')
    expect(b.rollbackMelt).toHaveBeenCalledWith('op1', expect.any(String))
  })

  it('poll maps melt states', async () => {
    const t = await adapter.prepare({ txId: 'tx1', accountId: MINT, amount: sat(100), recipient: OFFER } as never)
    ;(b.checkMelt as ReturnType<typeof vi.fn>).mockResolvedValue({ state: 'pending' })
    expect(await adapter.poll(t)).toBe('in_transit')
    ;(b.checkMelt as ReturnType<typeof vi.fn>).mockResolvedValue({ state: 'finalized' })
    expect(await adapter.poll(t)).toBe('settled')
  })
})
