/**
 * Onchain SEND end to end vs a REAL cdk-mintd 0.18.3 + BDK backend on bitcoind regtest (scripts/onchain-e2e-dev.sh up).
 * Stack as the app wires it, minus UI: real gateway + operator, TransferLifecycleService (Dexie store), OnchainSendService,
 * transfer-tx-bridge (in-memory tx repo), transfer-sdk-bridge, coco watchers, stuck sweep. One wallet funded once by a real deposit.
 * Run: ONCHAIN_E2E_MINT_URL=http://localhost:8086 bunx vitest run src/__tests__/integration/coco-onchain-send-e2e.test.ts
 */
import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { generateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { createEventBus } from '@/core/events/event-bus'
import { toNumber } from '@/core/domain/amount'
import { isReclaimableSend, type Transaction } from '@/core/domain/transaction'
import { OnchainSendService } from '@/core/services/onchain-send.service'
import { OnchainReceiveService } from '@/core/services/onchain-receive.service'
import { TransferLifecycleService } from '@/core/services/transfer-lifecycle.service'
import { InsufficientBalanceError, OnchainSendInvalidRequestError, OnchainSendQuoteExpiredError } from '@/core/errors'
import { DexiePendingTransferStore } from '@/adapters/storage/dexie/dexie-pending-transfer-store'
import { getDatabase } from '@/adapters/storage/dexie/schema'
import { connectTransferTxBridge } from '@/composition/transfer-tx-bridge'
import { connectTransferSdkBridge } from '@/composition/transfer-sdk-bridge'
import type { TransactionRepository } from '@/core/ports/driven/transaction.repository.port'

const MINT = process.env.ONCHAIN_E2E_MINT_URL
const ACCOUNT = MINT?.replace(/\/$/, '') ?? ''
const STEP = 180_000
const seedState = vi.hoisted(() => ({ mnemonic: '' }))
vi.mock('@/modules/cashu/internal/seed-getter', async () => {
  const { mnemonicToSeedSync } = await import('@scure/bip39')
  return { getSeed: async () => mnemonicToSeedSync(seedState.mnemonic) }
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const t0 = Date.now()
const log = (msg: string) => console.info(`[send-e2e +${Math.round((Date.now() - t0) / 1000)}s] ${msg}`)
async function waitFor<T>(fn: () => Promise<T | undefined | false>, what: string, timeoutMs = 150_000, stepMs = 1_500): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await sleep(stepMs)
  }
}
const btc = (...args: string[]) => execFileSync('scripts/onchain-e2e-dev.sh', ['btc', ...args], { encoding: 'utf8' }).trim()
const satsToBtc = (sats: number) => `${Math.floor(sats / 1e8)}.${String(sats % 1e8).padStart(8, '0')}`
const mine = (n = 1) => btc('generatetoaddress', String(n), btc('-rpcwallet=miner', 'getnewaddress'))
const freshAddress = () => btc('-rpcwallet=miner', 'getnewaddress', '', 'bech32')
const outputSats = (txid: string, address: string) => {
  const vout = (JSON.parse(btc('getrawtransaction', txid, 'true')).vout as { value: number; scriptPubKey: { address?: string } }[]).find((o) => o.scriptPubKey.address === address)
  return vout ? Math.round(vout.value * 1e8) : undefined
}

describe.skipIf(!MINT)('onchain send vs real BDK mint (regtest)', () => {
  type Sdk = typeof import('@/modules/cashu/internal/coco-sdk')
  type Backend = typeof import('@/modules/cashu/internal/cashu-backend')
  let sdk: Sdk
  let backend: Backend
  let cashu: typeof import('@/modules/cashu')
  // the "persisted" tx table survives a stack rebuild (a restart), like the app's Dexie one
  const saved = new Map<string, Transaction>()
  const txRepo = {
    save: async (tx: Transaction) => { saved.set(tx.id, tx) },
    getById: async (id: string) => saved.get(id) ?? null,
    update: async (id: string, tx: Transaction) => { saved.set(id, tx) },
    list: async () => [...saved.values()], findAll: async () => [...saved.values()],
    delete: vi.fn(), deleteAll: vi.fn(), deleteOlderThan: vi.fn(),
  } as unknown as TransactionRepository
  const sends = () => [...saved.values()].filter((t) => t.direction === 'send')

  async function buildStack() {
    const manager = await sdk.getCocoManager()
    await sdk.enableWatchers()
    const eventBus = createEventBus()
    const settledEvents: string[] = []
    eventBus.on('transfer:settled', (e) => settledEvents.push(e.payload.transfer.txId))
    const gateway = cashu.createCashuOnchainSendGateway({ sha256, allowedNetworks: ['mainnet', 'regtest'] })
    const store = new DexiePendingTransferStore()
    const lifecycle = new TransferLifecycleService(store, new Map([['onchain', cashu.createCashuOnchainSendOperator()]]), eventBus, { resolve: async () => null, register: () => {} })
    const service = new OnchainSendService({ gateway, transfers: lifecycle })
    const offTx = connectTransferTxBridge({ eventBus, txRepo })
    const offSdk = connectTransferSdkBridge(manager as never, lifecycle)
    lifecycle.startStuckSweep(5_000)
    const stop = () => { lifecycle.stopStuckSweep(); offSdk(); offTx() }
    return { manager, eventBus, settledEvents, gateway, store, lifecycle, service, stop }
  }
  type Stack = Awaited<ReturnType<typeof buildStack>>
  let s: Stack

  const balance = async () => (await backend.getBalances())[ACCOUNT] ?? 0
  const reserved = async (st: Stack) => ((await st.manager.wallet.balances.byMint())[ACCOUNT]?.reserved?.toNumber() ?? 0)
  const transfers = () => getDatabase().pendingTransfers.toArray()
  /** Quote + send in one go (the 60 s quote lifetime is never an issue here). */
  async function send(st: Stack, address: string, amountSats: number) {
    const { quote, recommendedFeeId } = await st.service.quote({ accountId: ACCOUNT, address, amountSats })
    const result = await st.service.send({ quote, feeId: recommendedFeeId })
    return { quote, recommendedFeeId, ...result }
  }
  /** The tx is broadcast ~3 s after execute; mine once it is in the mempool, then wait for settlement. */
  async function broadcastAndMine(n = 1) {
    await waitFor(async () => JSON.parse(btc('getrawmempool')).length >= n, `${n} tx in mempool`, 60_000)
    mine(1)
  }
  const settledTx = (txId: string) => waitFor(async () => { const t = saved.get(txId); return t?.status === 'settled' ? t : false }, `tx ${txId} settled`)

  beforeAll(async () => {
    sdk = await import('@/modules/cashu/internal/coco-sdk')
    backend = await import('@/modules/cashu/internal/cashu-backend')
    cashu = await import('@/modules/cashu')
    btc('getblockcount')
    await sdk.resetCocoManager(); await sleep(2_000); await sdk.deleteCocoData()
    await getDatabase().pendingTransfers.clear()
    seedState.mnemonic = generateMnemonic(wordlist)
    await sdk.getCocoManager()
    await backend.addMint(MINT!)
    s = await buildStack()
    // fund through the real receive stack
    const deposits = new Map<string, Transaction>()
    const receive = new OnchainReceiveService({
      gateway: cashu.createCashuOnchainDepositGateway({ sha256, allowedNetworks: ['mainnet', 'regtest'] }),
      transactions: { save: async (t: Transaction) => { deposits.set(t.id, t) }, getById: async (id: string) => deposits.get(id) ?? null, list: async () => [...deposits.values()], findAll: async () => [...deposits.values()], update: vi.fn() } as never,
      eventBus: s.eventBus,
    })
    const stopReceive = receive.start()
    const { address } = await receive.getDepositAddress(ACCOUNT)
    btc('-rpcwallet=miner', 'sendtoaddress', address.address, satsToBtc(200_000))
    mine(1)
    await waitFor(async () => (await balance()) === 200_000, 'funded 200000', 150_000)
    stopReceive()
    log('funded 200000')
  }, STEP)
  afterAll(async () => { s?.stop(); await sdk?.resetCocoManager(); await sleep(2_000); await sdk?.deleteCocoData(); await getDatabase().pendingTransfers.clear() })

  it('1. happy path 30000: quote, send, pending row, reserve debited; settles after one block with txid / real fee / change refund', async () => {
    const before = await balance()
    const dest = freshAddress()
    const { quote, recommendedFeeId, transferId, txId } = await send(s, dest, 30_000)
    expect(quote.feeOptions).toHaveLength(1)
    expect(quote.feeOptions[0]).toMatchObject({ id: 0, targetBlocks: 1 })
    expect(recommendedFeeId).toBe(0)
    const reserve = quote.feeOptions[0].fee
    log(`quoted reserve ${reserve}`)

    expect((await s.lifecycle.getTransfer(transferId))?.phase).toBe('awaiting_confirmation')
    const pending = await waitFor(async () => saved.get(txId), 'pending tx row')
    expect(pending).toMatchObject({ direction: 'send', method: 'onchain', protocol: 'onchain', status: 'pending', fee: { quoted: { value: BigInt(reserve) } } })
    expect(pending.metadata).toMatchObject({ address: dest, quoteId: quote.id, feeId: 0 })
    expect((pending.metadata as { operationId?: string }).operationId).toBeTruthy()
    expect(pending.outcome).not.toBe('unclaimed')
    expect(isReclaimableSend(pending)).toBe(false)
    expect(await balance()).toBe(before - 30_000 - reserve)

    await broadcastAndMine()
    const t1 = Date.now()
    const tx = await settledTx(txId)
    log(`settled ${Math.round((Date.now() - t1) / 1000)}s after the block`)
    const meta = tx.metadata as { txid?: string; outpoint?: string; feeSats?: number }
    const effective = toNumber(tx.fee!.effective!)
    log(`fee quoted ${reserve} effective ${effective}`)
    expect(effective).toBeLessThan(reserve)
    expect(meta.feeSats).toBe(effective)
    expect(meta.outpoint).toMatch(new RegExp(`^${meta.txid}:\\d+$`)) // the vout index is not always 0 (change output)
    expect(outputSats(meta.txid!, dest)).toBe(30_000) // verified on chain
    expect((await s.lifecycle.getTransfer(transferId))?.phase).toBe('settled')
    await waitFor(async () => (await balance()) === before - 30_000 - effective, 'change refunded', 60_000)
    expect(sends().filter((t) => t.id === txId)).toHaveLength(1)
    expect(s.settledEvents.filter((id) => id === txId)).toHaveLength(1)
    expect(await reserved(s)).toBe(0)
  }, STEP)

  it('2. a quote cannot be sent twice: "already used", balance untouched by the second attempt', async () => {
    const { quote } = await s.service.quote({ accountId: ACCOUNT, address: freshAddress(), amountSats: 20_000 })
    await s.service.send({ quote, feeId: 0 })
    const after = await balance()
    await expect(s.service.send({ quote, feeId: 0 })).rejects.toBeInstanceOf(OnchainSendQuoteExpiredError)
    expect(await balance()).toBe(after)
    await broadcastAndMine()
    await waitFor(async () => (await s.store.listActive()).length === 0, 'send settled', 150_000)
  }, STEP)

  it('3. validation: below min / above max / wrong network / garbage never reach the mint', async () => {
    const cap = await s.manager.mint.checkPaymentMethodCapability({ mintUrl: ACCOUNT, operation: 'melt', method: 'onchain', unit: 'sat' })
    log(`capability minAmount typeof=${typeof cap.minAmount} ctor=${(cap.minAmount as object)?.constructor?.name}`)
    expect(await (await import('@/modules/cashu/internal/cashu-onchain-send')).getOnchainSendSupport(ACCOUNT)).toMatchObject({ supported: true, minSats: 546, maxSats: 500_000 })
    const create = vi.spyOn(s.manager.quotes.melt, 'create')
    const regtestOnly = cashu.createCashuOnchainSendGateway({ sha256, allowedNetworks: ['regtest'] })
    const dest = freshAddress()
    for (const amountSats of [545, 600_000]) {
      await expect(s.service.quote({ accountId: ACCOUNT, address: dest, amountSats })).rejects.toBeInstanceOf(OnchainSendInvalidRequestError)
    }
    await expect(regtestOnly.quote({ accountId: ACCOUNT, address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', amountSats: 1_000 })).rejects.toBeInstanceOf(OnchainSendInvalidRequestError)
    await expect(s.service.quote({ accountId: ACCOUNT, address: 'not an address', amountSats: 1_000 })).rejects.toBeInstanceOf(OnchainSendInvalidRequestError)
    expect(create).not.toHaveBeenCalled()
    create.mockRestore()
  }, STEP)

  it('4. insufficient funds: InsufficientBalanceError, nothing debited, no reserved proofs', async () => {
    const before = await balance()
    const { quote } = await s.service.quote({ accountId: ACCOUNT, address: freshAddress(), amountSats: Math.min(before + 1_000, 500_000) })
    const rows = (await transfers()).length
    const error = await s.service.send({ quote, feeId: 0 }).catch((e) => e)
    log(`insufficient: ${error?.constructor?.name} cause=${error?.cause?.constructor?.name}; transfer rows +${(await transfers()).length - rows}`)
    expect(error).toBeInstanceOf(InsufficientBalanceError)
    expect(await balance()).toBe(before)
    expect(await reserved(s)).toBe(0)
    expect((await s.store.listActive()).length).toBe(0)
    expect(sends().filter((t) => t.status === 'pending')).toHaveLength(0)
  }, STEP)

  it('5. restart mid-melt: rebuilt stack on the same DB recovers, settles once, one tx row, txid present', async () => {
    const dest = freshAddress()
    const { txId } = await send(s, dest, 15_000)
    s.stop()
    await sdk.resetCocoManager()
    s = await buildStack()
    await s.lifecycle.recoverTransfers()
    expect((await s.store.listActive()).map((t) => t.txId)).toContain(txId)
    await broadcastAndMine()
    const tx = await settledTx(txId)
    expect((tx.metadata as { txid?: string }).txid).toMatch(/^[0-9a-f]{64}$/)
    expect(outputSats((tx.metadata as { txid: string }).txid, dest)).toBe(15_000)
    expect(sends().filter((t) => t.id === txId)).toHaveLength(1)
    expect(s.settledEvents.filter((id) => id === txId)).toHaveLength(1)
  }, STEP)

  it('6. two parallel sends of two quotes settle after one block; balance consistent', async () => {
    const before = await balance()
    const dests = [freshAddress(), freshAddress()]
    const results = await Promise.all(dests.map((d) => send(s, d, 10_000)))
    await broadcastAndMine()
    const txs = await Promise.all(results.map((r) => settledTx(r.txId)))
    const fees = txs.reduce((sum, t) => sum + toNumber(t.fee!.effective!), 0)
    log(`parallel fees ${txs.map((t) => toNumber(t.fee!.effective!))}`)
    await waitFor(async () => (await balance()) === before - 20_000 - fees, 'balance consistent', 60_000)
    txs.forEach((t, i) => expect(outputSats((t.metadata as { txid: string }).txid, dests[i])).toBe(10_000))
    expect(new Set(sends().map((t) => t.id)).size).toBe(sends().length)
    expect(await reserved(s)).toBe(0)
  }, STEP)
})
