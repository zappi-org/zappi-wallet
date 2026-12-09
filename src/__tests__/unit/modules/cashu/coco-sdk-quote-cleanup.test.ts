/**
 * abandonMintQuote / removeMintFromCoco against the REAL coco-indexeddb schema
 * (fake-indexeddb). Coco 2 keeps quotes in a canonical table next to the legacy
 * coco_cashu_mint_quotes table; a surviving legacy row is re-imported as a
 * pending op by reconcileLegacyMintQuotes, so cleanup must remove both.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const captured = vi.hoisted(() => ({ repo: null as null | { db: unknown } }))

vi.mock('@cashu/coco-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@cashu/coco-core')>()
  return {
    ...actual,
    initializeCoco: vi.fn(async ({ repo }: { repo: { init(): Promise<void>; db: unknown } }) => {
      await repo.init()
      captured.repo = repo
      return { dispose: vi.fn(async () => undefined) }
    }),
  }
})

vi.mock('@/modules/cashu/internal/seed-getter', () => ({ getSeed: vi.fn(async () => new Uint8Array(64)) }))
vi.mock('@/modules/cashu/internal/logger', () => ({
  cocoLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

import { abandonMintQuote, deleteCocoData, getCocoManager, removeMintFromCoco } from '@/modules/cashu/internal/coco-sdk'

const A = 'https://mint-a.example'
const B = 'https://mint-b.example'

type Table = { put(row: unknown): Promise<unknown>; toArray(): Promise<Array<Record<string, unknown>>> }
const table = (name: string): Table => (captured.repo!.db as { table(n: string): Table }).table(name)

const legacy = (mintUrl: string, quote: string) => ({ mintUrl, quote, state: 'UNPAID', request: 'lnbc', amount: 1, unit: 'sat', expiry: 0 })
const canonical = (mintUrl: string, quoteId: string) => ({ mintUrl, method: 'bolt11', quoteId, state: 'UNPAID' })
const op = (id: string, mintUrl: string, quoteId: string) => ({ id, mintUrl, method: 'bolt11', quoteId, state: 'pending' })

async function seed() {
  await getCocoManager()
  for (const [mint, q] of [[A, 'q1'], [A, 'q2'], [B, 'q1']] as const) {
    await table('coco_cashu_mint_quotes').put(legacy(mint, q))
    await table('coco_cashu_canonical_mint_quotes').put(canonical(mint, q))
    await table('coco_cashu_mint_operations').put(op(`op-${mint}-${q}`, mint, q))
  }
}

const keys = async (name: string, field: string) =>
  (await table(name).toArray()).map((r) => `${r.mintUrl as string}|${r[field] as string}`).sort()

describe('coco-sdk quote cleanup (real coco-indexeddb schema)', () => {
  beforeEach(async () => {
    captured.repo = null
    await deleteCocoData()
  })
  afterEach(async () => {
    await deleteCocoData()
  })

  it('abandonMintQuote removes canonical + ops + legacy row for that quote only', async () => {
    await seed()

    await abandonMintQuote(A, 'q1')

    expect(await keys('coco_cashu_canonical_mint_quotes', 'quoteId')).toEqual([`${A}|q2`, `${B}|q1`])
    expect(await keys('coco_cashu_mint_quotes', 'quote')).toEqual([`${A}|q2`, `${B}|q1`])
    expect((await table('coco_cashu_mint_operations').toArray()).map((o) => o.id).sort()).toEqual([
      `op-${A}-q2`,
      `op-${B}-q1`,
    ])
  })

  it('removeMintFromCoco clears legacy and canonical quote tables for that mint only', async () => {
    await seed()

    await removeMintFromCoco(A)

    expect(await keys('coco_cashu_canonical_mint_quotes', 'quoteId')).toEqual([`${B}|q1`])
    expect(await keys('coco_cashu_mint_quotes', 'quote')).toEqual([`${B}|q1`])
    expect((await table('coco_cashu_mint_operations').toArray()).map((o) => o.mintUrl)).toEqual([B])
  })
})
