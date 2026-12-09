/**
 * Integration: migrated cashu backend (coco-core 2 / cashu-ts 5) vs a REAL mint.
 *
 * Mint: cdk-mintd 0.18.3, fakewallet backend (fake lightning, no real funds), started
 * by /home/jin/github.com/zappi-wallet-coco2-db/scripts/fakemint-dev.sh up
 * Run:  FAKEMINT_URL=http://localhost:8085 bunx vitest run src/__tests__/integration
 * Without FAKEMINT_URL the whole suite is skipped (CI has no mint).
 *
 * Environment: default jsdom, NOT the node environment. The shared setup file
 * (src/__tests__/setup.ts) touches `window`, so switching to node crashes before any test;
 * vitest keeps Node's real fetch under jsdom, so requests still hit the network (no CORS in Node).
 *
 * What fakewallet does (observed):
 *  - a bolt11 mint quote flips UNPAID -> PAID by itself ~2-3 s after creation;
 *  - it pays ANY bolt11 on melt, including another mint quote's invoice, and
 *    fee_reserve is 1 sat (reserve_fee_min=1, fee_percent=0);
 *  - mintd logs no GET requests, so request counting is done on the wallet side by
 *    wrapping fetch (see "request count" test; informational, not asserted).
 *
 * Isolation: Dexie (externalised, loaded once) binds the global IndexedDB at import, so
 * a second IDBFactory cannot be swapped in. Wallets are isolated serially instead:
 * deleteCocoData() disposes the manager and drops the funds DB before each wallet.
 * Every wallet gets a FRESH random mnemonic: the mint keeps signed blinded messages, and a
 * deterministic wallet re-using seed + counter 0 against the same persistent mint hits
 * "UNIQUE constraint failed: blind_signature.blinded_message" (-> "Invoice already paid or
 * pending"). Mnemonics are never logged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'

const MINT = process.env.FAKEMINT_URL

const newMnemonic = () => generateMnemonic(wordlist)

const seedState = vi.hoisted(() => ({ mnemonic: '' }))

vi.mock('@/modules/cashu/internal/seed-getter', async () => {
  const { mnemonicToSeedSync } = await import('@scure/bip39')
  return { getSeed: async () => mnemonicToSeedSync(seedState.mnemonic) }
})

async function waitFor<T>(fn: () => Promise<T | undefined | false>, what: string, timeoutMs = 30_000, stepMs = 500): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, stepMs))
  }
}

describe.skipIf(!MINT)('coco 2 backend vs fakewallet mint', () => {
  type Backend = typeof import('@/modules/cashu/internal/cashu-backend')
  type Sdk = typeof import('@/modules/cashu/internal/coco-sdk')
  let backend: Backend
  let sdk: Sdk

  async function openWallet(mnemonic: string): Promise<void> {
    await sdk.deleteCocoData() // dispose + drop the funds DB: a fresh wallet
    seedState.mnemonic = mnemonic
    await sdk.getCocoManager()
    await backend.addMint(MINT!)
  }

  const balance = async () => (await backend.getBalances())[MINT!.replace(/\/$/, '')] ?? 0

  async function paidQuote(amount: number) {
    const q = await backend.createMintQuote(MINT!, amount)
    await waitFor(async () => (await backend.checkMintQuote(MINT!, q.quote))?.state === 'PAID', `quote ${q.quote} PAID`)
    return q
  }

  async function fund(amount: number): Promise<void> {
    const q = await paidQuote(amount)
    await backend.redeemMintQuote(MINT!, q.quote, amount)
    await waitFor(async () => (await balance()) === amount, `balance ${amount}`, 10_000, 200)
  }

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    sdk = await import('@/modules/cashu/internal/coco-sdk')
    backend = await import('@/modules/cashu/internal/cashu-backend')
  })

  afterEach(async () => {
    await sdk.deleteCocoData()
    vi.restoreAllMocks()
  })

  it('1. receive: paid quote redeems once; a second redeem does not mint twice; no-op quote reconciles as pending', async () => {
    await openWallet(newMnemonic())

    const fresh = await backend.createMintQuote(MINT!, 100)
    // canonical quote, no op yet: pending (not null => reconcile would mark the receive failed)
    await expect(backend.getMintOpStateLocal(MINT!, fresh.quote)).resolves.toEqual({ state: 'pending' })
    await expect(backend.getMintOpStateLocal(MINT!, 'unknown-quote')).resolves.toBeNull()

    await waitFor(async () => (await backend.checkMintQuote(MINT!, fresh.quote))?.state === 'PAID', 'PAID')
    await backend.redeemMintQuote(MINT!, fresh.quote, 100)
    await waitFor(async () => (await balance()) === 100, 'balance 100', 10_000, 200)

    // a second redeem: whatever it does, it must not mint again nor lose state
    const second = await backend.redeemMintQuote(MINT!, fresh.quote, 100).then(() => 'ok', (e: Error) => e.message)
    console.info(`[fakemint] second redeem of a finalized quote ->`, second)
    expect(await balance()).toBe(100)
    await expect(backend.getMintOpStateLocal(MINT!, fresh.quote)).resolves.toEqual({ state: 'finalized' })
  }, 90_000)

  it('2. send 40 from A, receive in a fresh wallet B', async () => {
    await openWallet(newMnemonic())
    await fund(100)

    const prepared = await backend.prepareSend({ mintUrl: MINT!, amount: 40 })
    const { token } = await backend.executeSend(prepared.operationId)
    const balanceA = await balance()
    expect(balanceA).toBe(100 - 40 - prepared.fee)

    await openWallet(newMnemonic())
    const received = await backend.receiveToken(token)
    expect(received.amount + received.fee).toBe(40)
    await waitFor(async () => (await balance()) === received.amount, 'B balance', 10_000, 200)
    expect(await balance()).toBe(40 - received.fee)
  }, 120_000)

  it('3. melt: pays a bolt11 invoice; balance drops by amount + fee; immediate finalize pushes coco_push_received once', async () => {
    await openWallet(newMnemonic())
    await fund(100)

    const counters = await import('@/adapters/telemetry/net-counters')
    const bridge = await import('@/composition/transfer-sdk-bridge')
    const lifecycle = { resolveByOperationRef: vi.fn().mockResolvedValue(true), resolveReclaimByOperationRef: vi.fn() }
    const before = counters.peekPendingNetCounters().get('coco_push_received') ?? 0
    const manager = await sdk.getCocoManager()
    const stop = bridge.connectTransferSdkBridge(manager as never, lifecycle as never)

    try {
      const invoice = await backend.createMintQuote(MINT!, 20) // fakewallet pays any bolt11
      const melt = await backend.prepareMelt(MINT!, invoice.request)
      expect(melt.amount).toBe(20)
      const result = await backend.executeMelt(melt.operationId)
      expect(result.state).toBe('finalized')

      await waitFor(async () => lifecycle.resolveByOperationRef.mock.calls.length > 0, 'bridge settle', 5_000, 100)
      await new Promise((r) => setTimeout(r, 500)) // let a duplicate event show up if there is one
      expect(lifecycle.resolveByOperationRef).toHaveBeenCalledTimes(1)
      expect(lifecycle.resolveByOperationRef).toHaveBeenCalledWith(melt.quoteId, 'settled')
      expect((counters.peekPendingNetCounters().get('coco_push_received') ?? 0) - before).toBe(1)

      const fee = result.effectiveFee ?? melt.fee_reserve
      expect(await balance()).toBe(100 - melt.amount - fee - melt.swap_fee)
    } finally {
      stop()
    }
  }, 120_000)

  it('4. restore: same mnemonic, empty database, restoreWallet brings the balance back', async () => {
    const mnemonicA = newMnemonic()
    await openWallet(mnemonicA)
    await fund(100)
    expect(await balance()).toBe(100)

    await openWallet(mnemonicA) // wipes local state, same seed
    expect(await balance()).toBe(0)
    await backend.restoreWallet(MINT!)

    await waitFor(async () => (await balance()) === 100, 'restored balance', 30_000, 500)
  }, 120_000)

  it('5. concurrent redeem of one paid quote mints exactly once', async () => {
    await openWallet(newMnemonic())
    const q = await paidQuote(100)

    const results = await Promise.allSettled([
      backend.redeemMintQuote(MINT!, q.quote, 100),
      backend.redeemMintQuote(MINT!, q.quote, 100),
    ])
    console.info('[fakemint] concurrent redeem outcomes:', results.map((r) => (r.status === 'fulfilled' ? 'ok' : (r.reason as Error).message)))

    await waitFor(async () => (await balance()) >= 100, 'balance >= 100', 15_000, 200)
    await new Promise((r) => setTimeout(r, 1_000))
    expect(await balance()).toBe(100) // never double
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true)
    // wallet is not broken: the op finalized, and a later send still works
    await expect(backend.getMintOpStateLocal(MINT!, q.quote)).resolves.toEqual({ state: 'finalized' })
    const prepared = await backend.prepareSend({ mintUrl: MINT!, amount: 10 })
    await expect(backend.executeSend(prepared.operationId)).resolves.toHaveProperty('token')
  }, 120_000)

  it('6. request count after an immediately finalized melt (informational)', async () => {
    await openWallet(newMnemonic())
    await fund(100)
    await sdk.enableWatchers() // as the app does after unlock (mint-op + proof-state watchers)

    const realFetch = globalThis.fetch
    const counts = new Map<string, number>()
    let counting = false
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (counting) {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        const key = `${init?.method ?? 'GET'} ${url.pathname.replace(/[0-9a-f-]{36}/g, ':id')}`
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
      return realFetch(input, init)
    }) as typeof fetch

    try {
      const invoice = await backend.createMintQuote(MINT!, 20)
      const melt = await backend.prepareMelt(MINT!, invoice.request)
      counting = true
      const result = await backend.executeMelt(melt.operationId)
      expect(result.state).toBe('finalized')
      await new Promise((r) => setTimeout(r, 60_000))
      counting = false
      const total = [...counts.values()].reduce((a, b) => a + b, 0)
      console.info(`[fakemint] HTTP requests in the 60 s after an immediately finalized melt: ${total}`, Object.fromEntries(counts))
    } finally {
      globalThis.fetch = realFetch
    }
  }, 120_000)
})
