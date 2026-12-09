/**
 * coco-indexeddb 1.0.1 -> 2.0.0 database upgrade reproduction.
 *
 * Builds a real 1.0.1-era (Dexie schema v17) database with raw Dexie, then opens it with the
 * installed 2.0.0 IndexedDbRepositories. Asserts the DESIRED behaviour (upgrade succeeds, data
 * intact). Suspect: 2.0.0 v28 changes the primary key of coco_cashu_melt_quotes, which Dexie 4
 * refuses ("Not yet support for changing primary key").
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Dexie from 'dexie'
import { IndexedDbRepositories } from '@cashu/coco-indexeddb'

const DB_NAME = 'zappi-coco-wallet'
const MINT = 'https://mint.example.com'
const KEYSET = '00aabbccddeeff00'

// Copied literally from the 1.0.1 package: db.version(17).stores({...}) in
// zappi-wallet/node_modules/@cashu/coco-indexeddb/dist/index.js (line ~358).
const V17 = {
  coco_cashu_mints: '&mintUrl, name, updatedAt, trusted',
  coco_cashu_keysets: '&[mintUrl+id], mintUrl, id, updatedAt, unit',
  coco_cashu_counters: '&[mintUrl+keysetId]',
  coco_cashu_proofs:
    '&[mintUrl+secret], [mintUrl+state], [mintUrl+id+state], state, mintUrl, id, usedByOperationId, createdByOperationId',
  coco_cashu_mint_quotes: '&[mintUrl+quote], state, mintUrl',
  coco_cashu_melt_quotes: '&[mintUrl+quote], state, mintUrl',
  coco_cashu_history:
    '++id, mintUrl, type, createdAt, [mintUrl+quoteId+type], [mintUrl+operationId]',
  coco_cashu_keypairs: '&publicKey, createdAt, derivationIndex',
  coco_cashu_send_operations: '&id, state, mintUrl',
  coco_cashu_melt_operations: '&id, state, mintUrl, [mintUrl+quoteId]',
  coco_cashu_receive_operations: '&id, state, mintUrl',
  coco_cashu_auth_sessions: '&mintUrl',
  coco_cashu_mint_operations: '&id, state, mintUrl, [mintUrl+quoteId]',
}

const proofRow = (secret: string, amount: number, state: string) => ({
  mintUrl: MINT,
  id: KEYSET,
  amount,
  secret,
  C: '02' + 'ab'.repeat(32),
  dleqJson: null,
  witness: null,
  state,
  createdAt: 1_700_000_000,
  usedByOperationId: null,
  createdByOperationId: null,
})

const SEEDED_READY = 8

const MINT2 = 'https://mint2.example.com'
const NOW_S = 1_700_000_000

type RawSeed = (raw: Dexie) => Promise<void>

async function createV17(seed: boolean, extra?: RawSeed): Promise<void> {
  const raw = new Dexie(DB_NAME)
  raw.version(17).stores(V17)
  await raw.open()
  if (seed) {
    await raw.table('coco_cashu_mints').put({
      mintUrl: MINT,
      name: 'Test Mint',
      mintInfo: JSON.stringify({ name: 'Test Mint' }),
      trusted: true,
      createdAt: NOW_S,
      updatedAt: NOW_S,
    })
    await raw.table('coco_cashu_keysets').put({
      mintUrl: MINT,
      id: KEYSET,
      unit: 'sat',
      keypairs: JSON.stringify({ '1': '02' + 'ef'.repeat(32) }),
      active: 1,
      feePpk: 0,
      updatedAt: NOW_S,
    })
    await raw.table('coco_cashu_proofs').bulkPut([
      proofRow('secret-ready', SEEDED_READY, 'ready'),
      proofRow('secret-inflight', 4, 'inflight'),
      proofRow('secret-spent', 2, 'spent'),
    ])
    await raw.table('coco_cashu_counters').put({ mintUrl: MINT, keysetId: KEYSET, counter: 7 })
    await raw.table('coco_cashu_mint_quotes').put({
      mintUrl: MINT,
      quote: 'mint-q1',
      state: 'UNPAID',
      request: 'lnbc1mintrequest',
      amount: 21,
      unit: 'sat',
      expiry: 1_800_000_000,
      pubkey: null,
    })
    await raw.table('coco_cashu_melt_quotes').put({
      mintUrl: MINT,
      quote: 'melt-q1',
      state: 'UNPAID',
      request: 'lnbc1meltrequest',
      amount: 10,
      unit: 'sat',
      expiry: 1_800_000_000,
      fee_reserve: 1,
      payment_preimage: null,
    })
    await raw.table('coco_cashu_history').add({
      mintUrl: MINT,
      type: 'mint',
      unit: 'sat',
      amount: 21,
      createdAt: NOW_S,
      metadata: null,
      quoteId: 'mint-q1',
      operationId: null,
      state: 'UNPAID',
      paymentRequest: 'lnbc1mintrequest',
    })
  }
  if (extra) await extra(raw)
  raw.close()
}

const mintOp = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  state: 'pending',
  mintUrl: MINT,
  createdAt: NOW_S,
  updatedAt: NOW_S,
  method: 'bolt11',
  quoteId: `q-${id}`,
  request: `lnbc-${id}`,
  amount: 21,
  unit: 'sat',
  ...over,
})

const meltOp = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  state: 'executing',
  mintUrl: MINT,
  createdAt: NOW_S,
  updatedAt: NOW_S,
  method: 'bolt11',
  quoteId: 'melt-q1',
  amount: 10,
  fee_reserve: 1,
  swap_fee: 0,
  inputAmount: 12,
  changeAmount: 1,
  effectiveFee: 1,
  unit: 'sat',
  methodDataJson: JSON.stringify({ invoice: 'lnbc-melt-op' }),
  ...over,
})

const opened: IndexedDbRepositories[] = []
// console output is captured (not discarded) so tests can assert on it
const logs: string[] = []

async function openWith2(name = DB_NAME): Promise<IndexedDbRepositories> {
  const repos = new IndexedDbRepositories({ name })
  opened.push(repos)
  await repos.init()
  // init alone does not open the DB; the first table access does
  await repos.proofRepository.getReadyProofs(MINT)
  return repos
}

function nativeInfo(name = DB_NAME): Promise<{ version: number; stores: string[] }> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name)
    req.onsuccess = () => {
      const db = req.result
      const info = { version: db.version, stores: Array.from(db.objectStoreNames).sort() }
      db.close()
      resolve(info)
    }
    req.onerror = () => reject(req.error)
  })
}

function nativeKeyPath(table: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME)
    req.onsuccess = () => {
      const db = req.result
      const kp = db.transaction(table).objectStore(table).keyPath
      db.close()
      resolve(kp)
    }
    req.onerror = () => reject(req.error)
  })
}

/** Read rows with schema-less Dexie (opens whatever is on disk). */
async function rows(table: string): Promise<Array<Record<string, unknown>>> {
  const d = new Dexie(DB_NAME)
  await d.open()
  const r = await d.table(table).toArray()
  d.close()
  return r
}

const toNum = (a: unknown): number =>
  typeof a === 'number' ? a : (a as { toNumber(): number }).toNumber()

const readySum = async (repos: IndexedDbRepositories) =>
  (await repos.proofRepository.getReadyProofs(MINT)).reduce((s, p) => s + toNum(p.amount), 0)

describe('coco-indexeddb 1.0.1 -> 2.0.0 database upgrade', () => {
  beforeEach(async () => {
    logs.length = 0
    for (const level of ['error', 'warn', 'log', 'info'] as const) {
      vi.spyOn(console, level).mockImplementation((...a: unknown[]) => {
        logs.push(`${level}: ${a.map(String).join(' ')}`)
      })
    }
    await Dexie.delete(DB_NAME)
    await Dexie.delete('fresh-ref')
  })
  afterEach(async () => {
    // close connections first so Dexie.delete does not log "Another connection wants to delete"
    for (const r of opened.splice(0)) (r as unknown as { db: { close(): void } }).db.close()
    vi.restoreAllMocks()
    await Dexie.delete(DB_NAME)
    await Dexie.delete('fresh-ref')
  })

  it('S0: empty v17 database opens with 2.0.0', async () => {
    await createV17(false)
    await expect(openWith2()).resolves.toBeDefined()
  })

  it('S1: normal wallet upgrades with data intact', async () => {
    await createV17(true)

    const repos = await openWith2()

    expect(await readySum(repos)).toBe(SEEDED_READY)
    expect(await repos.proofRepository.getInflightProofs([MINT])).toHaveLength(1)
    expect(await rows('coco_cashu_proofs')).toHaveLength(3)
    expect(await repos.counterRepository.getCounter(MINT, KEYSET)).toMatchObject({ counter: 7 })
    expect((await rows('coco_cashu_history')).length).toBe(1)
    expect((await nativeInfo()).version).toBe(320)
  })

  it('S1+: legacy melt quote is re-keyed, no temp table or leftovers remain', async () => {
    await createV17(true)
    await openWith2()
    // fresh reference install defines the 2.0.0 table list
    await openWith2('fresh-ref')

    const upgraded = await nativeInfo()
    const fresh = await nativeInfo('fresh-ref')
    expect(upgraded.stores).not.toContain('coco_cashu_melt_quotes_rekey_tmp')
    expect(upgraded.stores).toEqual(fresh.stores)

    const melt = await rows('coco_cashu_melt_quotes')
    expect(melt).toHaveLength(1)
    expect(melt[0]).toMatchObject({
      mintUrl: MINT,
      method: 'bolt11',
      quoteId: 'melt-q1',
      quote: 'melt-q1',
      state: 'UNPAID',
      amount: '10',
      fee_reserve: '1',
    })
    const d = new Dexie(DB_NAME)
    await d.open()
    expect(await d.table('coco_cashu_melt_quotes').get([MINT, 'bolt11', 'melt-q1'])).toBeDefined()
    d.close()
  })

  it('fresh install: native v320, no temp table, melt quotes keyed by [mintUrl+method+quoteId]', async () => {
    await openWith2()
    const info = await nativeInfo()
    expect(info.version).toBe(320)
    expect(info.stores).not.toContain('coco_cashu_melt_quotes_rekey_tmp')
    expect(await nativeKeyPath('coco_cashu_melt_quotes')).toEqual(['mintUrl', 'method', 'quoteId'])
  })

  it('S2: mint op with empty quoteId is deleted, others survive', async () => {
    await createV17(true, async (raw) => {
      await raw.table('coco_cashu_mint_operations').bulkPut([
        mintOp('keep'),
        mintOp('empty', { quoteId: '' }),
      ])
    })
    await openWith2()
    const ids = (await rows('coco_cashu_mint_operations')).map((r) => r.id)
    expect(ids).toEqual(['keep'])
  })

  it('S3: legacy numeric amounts are normalized to strings; totals unchanged', async () => {
    await createV17(true, async (raw) => {
      await raw.table('coco_cashu_send_operations').put({
        id: 'send1', state: 'pending', mintUrl: MINT, createdAt: NOW_S, updatedAt: NOW_S,
        amount: 5, fee: 1, inputAmount: 6,
      })
      await raw.table('coco_cashu_receive_operations').put({
        id: 'recv1', state: 'init', mintUrl: MINT, createdAt: NOW_S, updatedAt: NOW_S,
        amount: 7, fee: 0,
      })
      await raw.table('coco_cashu_melt_operations').put(meltOp('melt1', { state: 'init' }))
      await raw.table('coco_cashu_mint_operations').put(mintOp('mint1'))
    })
    const repos = await openWith2()
    expect(await readySum(repos)).toBe(SEEDED_READY)

    const checks: Array<[string, Record<string, string>]> = [
      ['coco_cashu_proofs', { amount: 'string' }],
      ['coco_cashu_mint_quotes', { amount: 'string' }],
      ['coco_cashu_melt_quotes', { amount: 'string', fee_reserve: 'string' }],
      ['coco_cashu_history', { amount: 'string' }],
      ['coco_cashu_send_operations', { amount: 'string', fee: 'string', inputAmount: 'string' }],
      ['coco_cashu_receive_operations', { amount: 'string', fee: 'string' }],
      ['coco_cashu_melt_operations', { amount: 'string', fee_reserve: 'string', swap_fee: 'string', inputAmount: 'string', changeAmount: 'string', effectiveFee: 'string' }],
      ['coco_cashu_mint_operations', { amount: 'string' }],
    ]
    for (const [table, cols] of checks) {
      const all = await rows(table)
      expect(all.length, table).toBeGreaterThan(0)
      for (const r of all) {
        for (const c of Object.keys(cols)) {
          expect(typeof r[c], `${table}.${c}`).toBe('string')
          expect(r[c], `${table}.${c}`).toMatch(/^\d+$/)
        }
      }
    }
    const proofs = await rows('coco_cashu_proofs')
    expect(proofs.map((p) => p.amount).sort()).toEqual(['2', '4', '8'])
  })

  it('S4: legacy mint quotes -> canonical rows', async () => {
    await createV17(true, async (raw) => {
      await raw.table('coco_cashu_mint_operations').bulkPut([
        mintOp('paid', { state: 'pending', lastObservedRemoteState: 'PAID' }),
        mintOp('issued', { state: 'finalized' }), // no observed state -> ISSUED
        mintOp('unpaid', { state: 'pending' }),
        mintOp('norequest', { request: undefined }),
      ])
    })
    await openWith2()

    const canon = await rows('coco_cashu_canonical_mint_quotes')
    const by = (q: string) => canon.find((r) => r.quoteId === q)

    expect(by('q-paid')).toMatchObject({ mintUrl: MINT, method: 'bolt11', state: 'PAID', amount: '21', amountPaid: '21', amountIssued: '0', unit: 'sat' })
    expect(by('q-issued')).toMatchObject({ state: 'ISSUED', amountPaid: '21', amountIssued: '21' })
    expect(by('q-unpaid')).toMatchObject({ state: 'UNPAID', amountPaid: '0', amountIssued: '0' })
    expect(by('q-norequest')).toBeUndefined()
    // legacy row with no op: never promoted, stays in the legacy table only
    expect(by('mint-q1')).toBeUndefined()
    expect(canon).toHaveLength(3)
    const legacy = await rows('coco_cashu_mint_quotes')
    expect(legacy.map((r) => r.quote)).toEqual(['mint-q1'])
  })

  it('S5: in-flight operations survive', async () => {
    await createV17(true, async (raw) => {
      await raw.table('coco_cashu_send_operations').put({
        id: 'send-p', state: 'pending', mintUrl: MINT, createdAt: NOW_S, updatedAt: NOW_S,
        amount: 5, fee: 1, inputAmount: 6,
      })
      await raw.table('coco_cashu_melt_operations').put(meltOp('melt-x'))
      await raw.table('coco_cashu_mint_operations').put(mintOp('mint-p'))
    })
    await openWith2()

    expect((await rows('coco_cashu_send_operations')).map((r) => [r.id, r.state])).toEqual([['send-p', 'pending']])
    expect((await rows('coco_cashu_melt_operations')).map((r) => [r.id, r.state])).toEqual([['melt-x', 'executing']])
    expect((await rows('coco_cashu_mint_operations')).map((r) => [r.id, r.state])).toEqual([['mint-p', 'pending']])
    const melt = await rows('coco_cashu_melt_quotes')
    expect(melt).toHaveLength(1)
    expect(melt[0]).toMatchObject({ mintUrl: MINT, method: 'bolt11', quoteId: 'melt-q1', state: 'PENDING', request: 'lnbc-melt-op', amount: '10', fee_reserve: '1', expiry: 1_800_000_000 })
  })

  it('S6: a failing upgrade aborts atomically (native v170, v17 data readable)', async () => {
    await createV17(true, async (raw) => {
      await raw.table('coco_cashu_melt_operations').put(meltOp('bad', { methodDataJson: '{bad' }))
    })

    await expect(openWith2()).rejects.toBeDefined()

    expect((await nativeInfo()).version).toBe(170)
    const raw = new Dexie(DB_NAME)
    raw.version(17).stores(V17)
    await raw.open()
    expect(await raw.table('coco_cashu_proofs').count()).toBe(3)
    expect(await raw.table('coco_cashu_melt_quotes').count()).toBe(1)
    raw.close()
  })

  it('multi-mint: same melt quote id on two mints both survive the re-key', async () => {
    await createV17(true, async (raw) => {
      await raw.table('coco_cashu_melt_quotes').put({
        mintUrl: MINT2, quote: 'melt-q1', state: 'PAID', request: 'lnbc-m2', amount: 3,
        unit: 'sat', expiry: 1_800_000_000, fee_reserve: 0, payment_preimage: 'pre',
      })
    })
    await openWith2()
    const melt = await rows('coco_cashu_melt_quotes')
    expect(melt.map((r) => [r.mintUrl, r.method, r.quoteId, r.state]).sort()).toEqual([
      [MINT, 'bolt11', 'melt-q1', 'UNPAID'],
      [MINT2, 'bolt11', 'melt-q1', 'PAID'],
    ])
  })

  it('GUARD: the coco-indexeddb bun patch is applied', () => {
    const dist = readFileSync(
      resolve(process.cwd(), 'node_modules/@cashu/coco-indexeddb/dist/index.js'),
      'utf8',
    )
    const msg =
      'coco-indexeddb patch is not applied: re-create it for the new version or drop it if upstream fixed v28'
    expect(dist.includes('db.version(27.1)'), msg).toBe(true)
    expect(dist.includes('coco_cashu_melt_quotes_rekey_tmp: null'), msg).toBe(true)
  })

  it('legacy melt quote that already has method/quoteId keeps them', async () => {
    await createV17(true, async (raw) => {
      await raw.table('coco_cashu_melt_quotes').put({
        mintUrl: MINT, quote: 'old-quote-field', quoteId: 'explicit-id', method: 'bolt12',
        state: 'PAID', request: 'lnbc-x', amount: 3, unit: 'sat', expiry: 1, fee_reserve: 0,
        payment_preimage: 'pre',
      })
    })
    await openWith2()
    const d = new Dexie(DB_NAME)
    await d.open()
    const row = await d.table('coco_cashu_melt_quotes').get([MINT, 'bolt12', 'explicit-id'])
    d.close()
    expect(row).toMatchObject({ quote: 'old-quote-field', quoteId: 'explicit-id', method: 'bolt12', state: 'PAID', amount: '3' })
    // the row is not duplicated under a derived bolt11/quote key
    const keys = (await rows('coco_cashu_melt_quotes')).map((r) => `${r.method}/${r.quoteId}`).sort()
    expect(keys).toEqual(['bolt11/melt-q1', 'bolt12/explicit-id'])
  })

  it('many rows: 300 melt quotes + 300 proofs survive intact, upgrade logs nothing', async () => {
    // kept small: Dexie modify() is quadratic under fake-indexeddb (2000 rows ~90s); see task #4 profile
    const MELTS = 300
    const meltSeed = (i: number) => ({
      mintUrl: i % 2 ? MINT : MINT2,
      quote: `mq-${i}`,
      state: i % 3 ? 'UNPAID' : 'PAID',
      request: `lnbc-${i}`,
      amount: i + 1,
      unit: 'sat',
      expiry: 1_800_000_000 + i,
      fee_reserve: i % 7,
      payment_preimage: i % 3 ? null : `pre-${i}`,
      customField: `keep-${i}`, // unknown column must not be lost
    })
    await createV17(true, async (raw) => {
      await raw.table('coco_cashu_melt_quotes').bulkPut(Array.from({ length: MELTS }, (_, i) => meltSeed(i)))
      await raw.table('coco_cashu_proofs').bulkPut(
        Array.from({ length: 300 }, (_, i) => proofRow(`bulk-${i}`, 1, 'spent')),
      )
    })
    logs.length = 0
    const t0 = Date.now()
    const repos = await openWith2()
    const upgradeMs = Date.now() - t0
    expect(upgradeMs).toBeLessThan(60_000)

    // no Dexie upgrade / schema-diff warning (nothing is allow-listed: any output fails)
    expect(logs).toEqual([])

    expect(await readySum(repos)).toBe(SEEDED_READY)
    expect(await rows('coco_cashu_proofs')).toHaveLength(303)

    const melt = await rows('coco_cashu_melt_quotes')
    expect(melt).toHaveLength(MELTS + 1) // + the seeded melt-q1
    const keys = new Set(melt.map((r) => `${r.mintUrl}|${r.method}|${r.quoteId}`))
    expect(keys.size).toBe(MELTS + 1)
    for (let i = 0; i < MELTS; i++) {
      expect(keys.has(`${meltSeed(i).mintUrl}|bolt11|mq-${i}`), `mq-${i}`).toBe(true)
    }
    const byId = new Map(melt.map((r) => [r.quoteId, r]))
    for (const i of [0, 1, 2, 150, 298, 299]) {
      const o = meltSeed(i)
      expect(byId.get(`mq-${i}`)).toMatchObject({
        ...o,
        amount: String(o.amount),
        fee_reserve: String(o.fee_reserve),
        method: 'bolt11',
        quoteId: `mq-${i}`,
      })
    }
  }, 120_000)
})
