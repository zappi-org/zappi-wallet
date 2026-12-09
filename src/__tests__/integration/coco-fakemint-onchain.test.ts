/**
 * Onchain receive (NUT-30) end to end vs a REAL cdk-mintd fakewallet (scripts/fakemint-dev.sh up):
 * internal module + CashuOnchainDepositAdapter + OnchainReceiveService, in-memory tx repo, real EventBus.
 * Run: FAKEMINT_URL=http://localhost:8085 bunx vitest run src/__tests__/integration/coco-fakemint-onchain.test.ts
 * Skipped without FAKEMINT_URL. Wallet isolation and the fresh-mnemonic rule: see coco-fakemint.test.ts.
 *
 * Facts of the fakewallet: an onchain quote is a bare REGTEST bech32 address (bcrt1q...), so the
 * gateway needs allowedNetworks to include 'regtest'; it marks the quote paid ~3 s after creation,
 * exactly 1000 sat, once; coco auto-claims it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { Amount } from '@cashu/coco-core'
import { createEventBus } from '@/core/events/event-bus'
import { toNumber } from '@/core/domain/amount'
import { OnchainReceiveService } from '@/core/services/onchain-receive.service'
import type { Transaction } from '@/core/domain/transaction'
import type { TransactionRepository } from '@/core/ports/driven/transaction.repository.port'
import type { DomainEvent } from '@/core/events/domain-events'

const MINT = process.env.FAKEMINT_URL
const ACCOUNT = MINT?.replace(/\/$/, '') ?? ''
const DEPOSIT_SATS = 1000

const seedState = vi.hoisted(() => ({ mnemonic: '' }))

vi.mock('@/modules/cashu/internal/seed-getter', async () => {
  const { mnemonicToSeedSync } = await import('@scure/bip39')
  return { getSeed: async () => mnemonicToSeedSync(seedState.mnemonic) }
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function waitFor<T>(fn: () => Promise<T | undefined | false>, what: string, timeoutMs = 30_000, stepMs = 300): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await sleep(stepMs)
  }
}

describe.skipIf(!MINT)('onchain receive vs fakewallet mint', () => {
  type Sdk = typeof import('@/modules/cashu/internal/coco-sdk')
  type Backend = typeof import('@/modules/cashu/internal/cashu-backend')
  let sdk: Sdk
  let backend: Backend

  /** A fresh wallet plus the real onchain stack on top of it. */
  async function openStack() {
    await sdk.deleteCocoData()
    seedState.mnemonic = generateMnemonic(wordlist)
    await sdk.getCocoManager()
    await sdk.enableWatchers() // what lifecycle.activate() does: without the watcher nothing observes the payment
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
    return { gateway, service, saved, events, balance }
  }
  type Stack = Awaited<ReturnType<typeof openStack>>

  /** Address created, fakewallet paid it, coco auto-claimed it, the service recorded it. */
  async function receiveDeposit() {
    const stack = await openStack()
    const stop = stack.service.start()
    const { address } = await stack.service.getDepositAddress(ACCOUNT)
    await waitFor(async () => stack.saved.size > 0 && (await stack.balance()) === DEPOSIT_SATS, 'deposit recorded', 40_000).catch(async (e) => {
      throw new Error(`${e.message} (saved ${stack.saved.size}, balance ${await stack.balance()}, quotes ${JSON.stringify(await stack.gateway.listAddresses(ACCOUNT, { refresh: true }), (_k, v) => (typeof v === 'bigint' ? Number(v) : v))})`)
    })
    await sleep(1_000) // a duplicate delivery would show up now
    return { ...stack, address, stop }
  }

  const settledMethods = (s: Stack) => s.events.map((e) => (e.type === 'receive:settled' ? e.payload.method : e.type))

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    sdk = await import('@/modules/cashu/internal/coco-sdk')
    backend = await import('@/modules/cashu/internal/cashu-backend')
  })

  afterEach(async () => {
    await sdk.deleteCocoData()
    vi.restoreAllMocks()
  })

  it('1. isSupported is true for the fakemint; an unreachable mint answers false instead of throwing', async () => {
    const { service } = await openStack()
    await expect(service.isSupported(ACCOUNT)).resolves.toBe(true)
    await expect(service.isSupported('http://localhost:1')).resolves.toBe(false)
  }, 60_000)

  it('2. getDepositAddress creates one quote-backed address and reuses it while unpaid', async () => {
    const { service, gateway } = await openStack()

    const first = await service.getDepositAddress(ACCOUNT)
    const second = await service.getDepositAddress(ACCOUNT)

    expect(first.address.address).toMatch(/^bcrt1q/)
    expect(second.address.id).toBe(first.address.id)
    expect(second.address.address).toBe(first.address.address)
    expect(await gateway.listAddresses(ACCOUNT)).toHaveLength(1)
  }, 60_000)

  it('3. the auto-claimed deposit becomes exactly one transaction, one settled event, +1000 balance', async () => {
    const { gateway, saved, events, balance, address, stop } = await receiveDeposit()

    expect([...saved.values()]).toHaveLength(1)
    const tx = [...saved.values()][0]
    expect(tx.id).toMatch(/^onchain-deposit:.+/)
    expect(tx).toMatchObject({ protocol: 'onchain', method: 'onchain', direction: 'receive', status: 'settled', accountId: ACCOUNT })
    expect(toNumber(tx.amount)).toBe(DEPOSIT_SATS)
    expect(tx.metadata).toMatchObject({ address: address.address, addressId: address.id })

    expect(await balance()).toBe(DEPOSIT_SATS)
    expect(settledMethods({ events } as Stack)).toStrictEqual(['onchain'])
    const claims = await gateway.listClaims(ACCOUNT)
    expect(claims.map((c) => `onchain-deposit:${c.depositId}`)).toStrictEqual([tx.id])
    stop()
  }, 90_000)

  it('4. sync afterwards records nothing new, and the used address is replaced by a new one', async () => {
    const { service, saved, address, stop } = await receiveDeposit()

    expect(await service.sync(ACCOUNT)).toBe(0)
    const next = await service.getDepositAddress(ACCOUNT)

    expect(saved.size).toBe(1)
    expect(next.address.id).not.toBe(address.id)
    expect(next.address.address).not.toBe(address.address)
    stop()
  }, 90_000)

  it('5. funds safety: a fully claimed quote cannot be claimed again', async () => {
    const { gateway, balance, address, stop } = await receiveDeposit()

    expect(await gateway.claim(address.id, ACCOUNT)).toStrictEqual([])
    expect(await balance()).toBe(DEPOSIT_SATS)

    // Raw probe: ask coco for a SECOND issuance of the same 1000 sat on the same quote.
    const manager = await sdk.getCocoManager()
    const identity = { mintUrl: ACCOUNT, quoteId: address.id }
    const outcome = await (async () => {
      try {
        const op = await manager.ops.mint.prepare({ quote: { ...identity, method: 'onchain' }, amount: Amount.from(DEPOSIT_SATS) })
        const executed = await manager.ops.mint.execute(op)
        return `prepared+executed -> ${executed.state}${executed.error ? ` (${executed.error})` : ''}`
      } catch (e) {
        return `rejected -> ${(e as Error).message}`
      }
    })()
    await sleep(1_000)
    console.info(`[fakemint] second 1000 sat issuance on a fully claimed onchain quote: ${outcome}; balance ${await balance()}`)

    // The mint (or coco) must never issue twice; a failing assertion here is a FUNDS BUG.
    expect(await balance()).toBe(DEPOSIT_SATS)
    stop()
  }, 90_000)

  it('6. sync racing the auto-claim at payment time still yields one transaction and 1000 sat', async () => {
    const stack = await openStack()
    const stop = stack.service.start()
    await stack.service.getDepositAddress(ACCOUNT)
    let recorded = 0

    await waitFor(async () => {
      recorded += await stack.service.sync(ACCOUNT)
      return stack.saved.size > 0 && (await stack.balance()) === DEPOSIT_SATS
    }, 'deposit recorded', 40_000)
    for (let i = 0; i < 5; i++) {
      recorded += await stack.service.sync(ACCOUNT)
      await sleep(300)
    }

    expect(stack.saved.size).toBe(1)
    expect(await stack.balance()).toBe(DEPOSIT_SATS)
    expect(settledMethods(stack)).toStrictEqual(['onchain'])
    expect(recorded).toBeLessThanOrEqual(1) // the callback or one sync wins, never both
    stop()
  }, 90_000)
})
