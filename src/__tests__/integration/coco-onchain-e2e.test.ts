/**
 * Onchain receive end to end vs a REAL cdk-mintd 0.18.3 with the BDK backend on bitcoind regtest
 * (scripts/onchain-e2e-dev.sh up; the mint polls the chain every ~30 s, num_confs=1).
 * Real internal module + CashuOnchainDepositAdapter + OnchainReceiveService, in-memory tx repo, real EventBus.
 * Run: ONCHAIN_E2E_MINT_URL=http://localhost:8086 bunx vitest run src/__tests__/integration/coco-onchain-e2e.test.ts
 * Skipped without ONCHAIN_E2E_MINT_URL. Wallet isolation / fresh-mnemonic rule: see coco-fakemint-onchain.test.ts.
 */
import { execFileSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { createEventBus } from '@/core/events/event-bus'
import { toNumber } from '@/core/domain/amount'
import { parseBitcoinAddress } from '@/core/domain/bitcoin-address'
import { OnchainReceiveService } from '@/core/services/onchain-receive.service'
import type { Transaction } from '@/core/domain/transaction'
import type { TransactionRepository } from '@/core/ports/driven/transaction.repository.port'
import type { DomainEvent } from '@/core/events/domain-events'

const MINT = process.env.ONCHAIN_E2E_MINT_URL
const ACCOUNT = MINT?.replace(/\/$/, '') ?? ''
const STEP = 180_000 // the mint polls the chain every ~30 s and a confirmation sometimes takes several polls (one 100 s wait timed out)

const seedState = vi.hoisted(() => ({ mnemonic: '' }))
vi.mock('@/modules/cashu/internal/seed-getter', async () => {
  const { mnemonicToSeedSync } = await import('@scure/bip39')
  return { getSeed: async () => mnemonicToSeedSync(seedState.mnemonic) }
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const t0 = Date.now()
const log = (msg: string) => console.info(`[onchain-e2e +${Math.round((Date.now() - t0) / 1000)}s] ${msg}`)

async function waitFor<T>(fn: () => Promise<T | undefined | false>, what: string, timeoutMs = 150_000, stepMs = 2_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await sleep(stepMs)
  }
}

// bitcoind regtest, driven through the rig script
const btc = (...args: string[]) => execFileSync('scripts/onchain-e2e-dev.sh', ['btc', ...args], { encoding: 'utf8' }).trim()
const satsToBtc = (sats: number) => `${Math.floor(sats / 1e8)}.${String(sats % 1e8).padStart(8, '0')}`
const pay = (address: string, sats: number) => btc('-rpcwallet=miner', 'sendtoaddress', address, satsToBtc(sats))
const mine = (n = 1) => btc('generatetoaddress', String(n), btc('-rpcwallet=miner', 'getnewaddress'))

describe.skipIf(!MINT)('onchain receive vs real BDK mint (regtest)', () => {
  type Sdk = typeof import('@/modules/cashu/internal/coco-sdk')
  type Backend = typeof import('@/modules/cashu/internal/cashu-backend')
  let sdk: Sdk
  let backend: Backend

  /**
   * Wipe the wallet. The disposed manager still finishes a write (quote upsert after a refresh) within ~1 s;
   * if the DB is deleted before that, Dexie silently reopens it and RESURRECTS the old quote, which the next
   * wallet (new seed, so no NUT-20 key for it) then hands out as a deposit address that can never be claimed.
   */
  async function wipeWallet() {
    await sdk.resetCocoManager()
    await sleep(2_000)
    await sdk.deleteCocoData()
  }

  /** Fresh wallet + the real onchain stack. Watchers are enabled unless `watchers: false` (backfill scenario). */
  async function openStack({ watchers = true } = {}) {
    await wipeWallet()
    seedState.mnemonic = generateMnemonic(wordlist)
    const manager = await sdk.getCocoManager()
    expect(await manager.quotes.mint.listPending({ method: 'onchain' })).toHaveLength(0) // nothing resurrected from a previous wallet
    if (watchers) await sdk.enableWatchers() // what lifecycle.activate() does
    await backend.addMint(MINT!)

    const { createCashuOnchainDepositGateway } = await import('@/modules/cashu')
    const gateway = createCashuOnchainDepositGateway({ sha256, allowedNetworks: ['mainnet', 'regtest'] })
    const saved = new Map<string, Transaction>()
    const transactions = {
      save: async (tx: Transaction) => { saved.set(tx.id, tx) },
      getById: async (id: string) => saved.get(id) ?? null,
      list: async () => [...saved.values()],
      findAll: async () => [...saved.values()],
      update: vi.fn(), delete: vi.fn(), deleteAll: vi.fn(), deleteOlderThan: vi.fn(),
    } as unknown as TransactionRepository
    const eventBus = createEventBus()
    const events: DomainEvent[] = []
    eventBus.on('receive:settled', (e) => events.push(e))
    const service = new OnchainReceiveService({ gateway, transactions, eventBus })
    const balance = async () => (await backend.getBalances())[ACCOUNT] ?? 0
    const txs = () => [...saved.values()]
    const amounts = () => txs().map((t) => toNumber(t.amount)).sort((a, b) => a - b)
    const snapshot = async () => {
      const [addr] = await gateway.listAddresses(ACCOUNT, { refresh: true })
      return `addr received=${addr?.receivedSats} claimed=${addr?.claimedSats}; claims=${(await gateway.listClaims(ACCOUNT)).length}; txs=${saved.size}; events=${events.length}; balance=${await balance()}`
    }
    return { gateway, service, saved, events, balance, txs, amounts, snapshot }
  }
  type Stack = Awaited<ReturnType<typeof openStack>>
  const expectRecorded = (s: Stack, sats: number[], balance: number) =>
    waitFor(async () => (await s.balance()) === balance && s.amounts().join() === [...sats].sort((a, b) => a - b).join(), `txs ${sats} / balance ${balance}`)
      .catch(async (e) => { throw new Error(`${e.message} (${await s.snapshot()})`) })

  beforeEach(async () => {
    sdk = await import('@/modules/cashu/internal/coco-sdk')
    backend = await import('@/modules/cashu/internal/cashu-backend')
  })
  afterEach(async () => { await wipeWallet() })

  it('1. supported; the address is a regtest bcrt1 address the app parser accepts; it is reused while unpaid', async () => {
    const { service } = await openStack()
    await expect(service.isSupported(ACCOUNT)).resolves.toBe(true)
    const first = await service.getDepositAddress(ACCOUNT)
    const second = await service.getDepositAddress(ACCOUNT)
    expect(first.address.address).toMatch(/^bcrt1/)
    expect(parseBitcoinAddress(first.address.address, { sha256 }, { allowedNetworks: ['regtest'] }).ok).toBe(true)
    expect(second.address.address).toBe(first.address.address)
    expect(second.address.id).toBe(first.address.id)
  }, STEP)

  it('2+3. unconfirmed is not credited; 1 conf records one tx; a second deposit to the used address is observed', async () => {
    const s = await openStack()
    const stop = s.service.start()
    const { address } = await s.service.getDepositAddress(ACCOUNT)

    pay(address.address, 5000)
    await sleep(45_000)
    log(`unconfirmed after 45s: ${await s.snapshot()}`)
    expect(await s.balance()).toBe(0)
    expect(s.saved.size).toBe(0)

    mine(1)
    const t1 = Date.now()
    await expectRecorded(s, [5000], 5000)
    log(`confirmed deposit recorded after ${Math.round((Date.now() - t1) / 1000)}s: ${await s.snapshot()}`)
    expect(s.txs()[0]).toMatchObject({ protocol: 'onchain', method: 'onchain', direction: 'receive', status: 'settled' })
    expect(s.events.map((e) => (e.type === 'receive:settled' ? e.payload.method : e.type))).toStrictEqual(['onchain'])

    // 3. second deposit to the SAME (now used) address
    pay(address.address, 3000)
    mine(1)
    const t2 = Date.now()
    await expectRecorded(s, [3000, 5000], 8000)
    log(`second deposit recorded after ${Math.round((Date.now() - t2) / 1000)}s: ${await s.snapshot()}`)
    expect(new Set(s.txs().map((t) => t.id)).size).toBe(2)
    expect(s.events).toHaveLength(2)
    const next = await s.service.getDepositAddress(ACCOUNT)
    log(`getDepositAddress after use: ${next.address.address === address.address ? 'SAME' : 'NEW'} address`)
    expect(await s.service.sync(ACCOUNT)).toBe(0)
    expect(s.saved.size).toBe(2)
    stop()
  }, 3 * STEP)

  it('4. two deposits to one address mined in ONE block: sum credited once, nothing doubled by sync', async () => {
    const s = await openStack()
    const stop = s.service.start()
    const { address } = await s.service.getDepositAddress(ACCOUNT)
    pay(address.address, 2000)
    pay(address.address, 4000)
    mine(1)
    await waitFor(async () => (await s.balance()) === 6000, 'balance 6000').catch(async (e) => { throw new Error(`${e.message} (${await s.snapshot()})`) })
    await sleep(2_000)
    log(`one block, two payments: txs=${s.amounts()} claims=${(await s.gateway.listClaims(ACCOUNT)).length} ${await s.snapshot()}`)
    const before = s.saved.size
    expect(await s.service.sync(ACCOUNT)).toBe(0)
    expect(s.saved.size).toBe(before)
    expect(s.amounts().reduce((a, b) => a + b, 0)).toBe(6000)
    expect(await s.balance()).toBe(6000)
    stop()
  }, 2 * STEP)

  it('5. backfill: a deposit seen while nothing ran is recorded exactly once by watchers + start + sync', async () => {
    const s = await openStack({ watchers: false })
    const { address } = await s.service.getDepositAddress(ACCOUNT)
    pay(address.address, 7000)
    mine(1)
    await sleep(75_000) // let the mint observe the confirmation
    expect(s.saved.size).toBe(0)

    await sdk.enableWatchers()
    const stop = s.service.start()
    const recorded = await s.service.sync(ACCOUNT)
    log(`backfill sync returned ${recorded}: ${await s.snapshot()}`)
    await expectRecorded(s, [7000], 7000)
    await sleep(3_000)
    expect(s.saved.size).toBe(1)
    expect(await s.balance()).toBe(7000)
    expect(s.events).toHaveLength(1)
    expect(await s.service.sync(ACCOUNT)).toBe(0)
    stop()
  }, 2 * STEP)

  it('6. amount precision: 123456 sat is credited and recorded exactly', async () => {
    const s = await openStack()
    const stop = s.service.start()
    const { address } = await s.service.getDepositAddress(ACCOUNT)
    pay(address.address, 123456)
    mine(1)
    await expectRecorded(s, [123456], 123456)
    stop()
  }, STEP)
})
