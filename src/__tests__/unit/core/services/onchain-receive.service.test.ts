import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OnchainReceiveService } from '@/core/services/onchain-receive.service'
import { OnchainReceiveInvalidAmountError, OnchainReceiveUnsupportedError } from '@/core/errors'
import { sat } from '@/core/domain/amount'
import { createEventBus } from '@/core/events/event-bus'
import type { DomainEvent } from '@/core/events/domain-events'
import type { Transaction } from '@/core/domain/transaction'
import type { OnchainDepositAddress, OnchainDepositClaim } from '@/core/domain/onchain-deposit'
import type { OnchainDepositGateway } from '@/core/ports/driven/onchain-deposit-gateway.port'
import type { TransactionRepository } from '@/core/ports/driven/transaction.repository.port'

const NOW = 1_000_000
const ACCOUNT = 'acct-1'
const CAP = 2_100_000_000_000_000

const makeAddress = (overrides: Partial<OnchainDepositAddress> = {}): OnchainDepositAddress => ({
  id: 'a1',
  accountId: ACCOUNT,
  address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
  createdAt: 1_000,
  expiresAt: null,
  receivedSats: 0n,
  claimedSats: 0n,
  ...overrides,
})

const makeClaim = (overrides: Partial<OnchainDepositClaim> = {}): OnchainDepositClaim => ({
  depositId: 'd1',
  addressId: 'a1',
  accountId: ACCOUNT,
  address: makeAddress().address,
  amount: sat(500),
  completedAt: 5_000,
  ...overrides,
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function makeGateway(initial: OnchainDepositAddress[] = [], opts: { supported?: boolean; createDelayMs?: number; claimMarksClaimed?: boolean } = {}) {
  const addresses = [...initial]
  const handlers: ((claim: OnchainDepositClaim) => void)[] = []
  const unsubscribe = vi.fn()
  const claims = new Map<string, OnchainDepositClaim[]>()
  // deliberately NOT filtered by account: the service must ignore other accounts itself
  const listed: OnchainDepositClaim[] = []
  let created = 0
  const gateway = {
    isSupported: vi.fn(async () => opts.supported ?? true),
    createAddress: vi.fn(async () => {
      if (opts.createDelayMs) await sleep(opts.createDelayMs)
      const address = makeAddress({ id: `new-${++created}`, address: `bc1qnew${created}`, createdAt: NOW })
      addresses.push(address)
      return address
    }),
    listAddresses: vi.fn(async () => [...addresses]),
    listClaims: vi.fn(async () => [...listed]),
    claim: vi.fn(async (addressId: string) => {
      await sleep(5) // lets a concurrent caller interleave
      if (opts.claimMarksClaimed) {
        const i = addresses.findIndex((a) => a.id === addressId)
        if (i >= 0) addresses[i] = { ...addresses[i], claimedSats: addresses[i].receivedSats }
      }
      return claims.get(addressId) ?? []
    }),
    onClaimed: vi.fn((handler: (claim: OnchainDepositClaim) => void) => {
      handlers.push(handler)
      return unsubscribe
    }),
  } satisfies OnchainDepositGateway
  return { gateway, addresses, handlers, unsubscribe, claims, listed }
}

function makeRepo(saveDelayMs = 0) {
  const store = new Map<string, Transaction>()
  const repo = {
    save: vi.fn(async (tx: Transaction) => {
      if (saveDelayMs) await sleep(saveDelayMs)
      store.set(tx.id, tx)
    }),
    getById: vi.fn(async (id: string) => store.get(id) ?? null),
    list: vi.fn(), update: vi.fn(), findAll: vi.fn(), delete: vi.fn(), deleteAll: vi.fn(), deleteOlderThan: vi.fn(),
  } satisfies TransactionRepository
  return { repo, store }
}

describe('OnchainReceiveService', () => {
  let events: DomainEvent[] // receive:settled only
  let all: DomainEvent[] // every event, in emit order
  let eventBus: ReturnType<typeof createEventBus>

  beforeEach(() => {
    events = []
    all = []
    eventBus = createEventBus()
    eventBus.on('receive:settled', (e) => { events.push(e); all.push(e) })
    eventBus.on('transactions:changed', (e) => void all.push(e))
  })

  const build = (initial: OnchainDepositAddress[] = [], opts: Parameters<typeof makeGateway>[1] & { saveDelayMs?: number } = {}) => {
    const g = makeGateway(initial, opts)
    const r = makeRepo(opts.saveDelayMs)
    const service = new OnchainReceiveService({ gateway: g.gateway, transactions: r.repo, eventBus, clock: () => NOW })
    return { service, ...g, ...r }
  }

  describe('getDepositAddress: address policy', () => {
    it('reuses an unused unexpired address and does not create one', async () => {
      const existing = makeAddress()
      const { service, gateway } = build([existing])
      const { address } = await service.getDepositAddress(ACCOUNT)
      expect(address).toBe(existing)
      expect(gateway.createAddress).not.toHaveBeenCalled()
      expect(gateway.listAddresses).toHaveBeenCalledWith(ACCOUNT, { refresh: true })
    })

    it.each<[string, OnchainDepositAddress[]]>([
      ['the only address is used', [makeAddress({ receivedSats: 1n })]],
      ['the only address is expired', [makeAddress({ expiresAt: NOW })]],
      ['every address is used or expired', [makeAddress({ id: 'u', receivedSats: 1n }), makeAddress({ id: 'e', expiresAt: NOW - 1 })]],
      ['there is no address yet', []],
      ['the only unused address belongs to another account', [makeAddress({ accountId: 'other' })]],
    ])('creates a new address when %s', async (_name, initial) => {
      const { service, gateway } = build(initial)
      const { address } = await service.getDepositAddress(ACCOUNT)
      expect(gateway.createAddress).toHaveBeenCalledTimes(1)
      expect(gateway.createAddress).toHaveBeenCalledWith(ACCOUNT)
      expect(address.id).toBe('new-1')
    })

    it('two concurrent calls create ONE address and return it to both', async () => {
      const { service, gateway } = build([], { createDelayMs: 20 })
      const [a, b] = await Promise.all([service.getDepositAddress(ACCOUNT), service.getDepositAddress(ACCOUNT)])
      expect(gateway.createAddress).toHaveBeenCalledTimes(1)
      expect(a.address.id).toBe(b.address.id)
    })
  })

  describe('getDepositAddress: unsupported and invalid input', () => {
    it('rejects with OnchainReceiveUnsupportedError and creates nothing', async () => {
      const { service, gateway } = build([], { supported: false })
      await expect(service.getDepositAddress(ACCOUNT)).rejects.toBeInstanceOf(OnchainReceiveUnsupportedError)
      expect(gateway.createAddress).not.toHaveBeenCalled()
    })

    it.each<[string, number]>([
      ['zero', 0],
      ['negative', -1],
      ['fractional', 1.5],
      ['NaN', NaN],
      ['above the 21M BTC cap', CAP + 1],
    ])('%s amount rejects with OnchainReceiveInvalidAmountError before the gateway is touched', async (_name, amountSats) => {
      const { service, gateway } = build()
      await expect(service.getDepositAddress(ACCOUNT, { amountSats })).rejects.toBeInstanceOf(OnchainReceiveInvalidAmountError)
      for (const fn of Object.values(gateway)) expect(fn).not.toHaveBeenCalled()
    })

    it.each<[string, boolean]>([['true', true], ['false', false]])('isSupported passes the gateway answer (%s)', async (_name, supported) => {
      const { service } = build([], { supported })
      await expect(service.isSupported(ACCOUNT)).resolves.toBe(supported)
    })
  })

  describe('getDepositAddress: BIP21 uri', () => {
    it.each<[string, Parameters<OnchainReceiveService['getDepositAddress']>[1], string]>([
      ['no options', undefined, 'bitcoin:ADDR'],
      ['amount', { amountSats: 100_000 }, 'bitcoin:ADDR?amount=0.001'],
      ['amount, label and message', { amountSats: 1, label: 'Luke Jr', message: 'hi' }, 'bitcoin:ADDR?amount=0.00000001&label=Luke%20Jr&message=hi'],
    ])('%s', async (_name, opts, template) => {
      const existing = makeAddress()
      const { service } = build([existing])
      const { uri } = await service.getDepositAddress(ACCOUNT, opts)
      expect(uri).toBe(template.replace('ADDR', existing.address))
    })
  })

  describe('sync', () => {
    const claimable = makeAddress({ id: 'a1', receivedSats: 500n })
    const nothing = makeAddress({ id: 'a2', receivedSats: 0n })
    const settled = makeAddress({ id: 'a3', receivedSats: 300n, claimedSats: 300n })

    it('claims only addresses with claimable > 0, records one tx and one event per claim', async () => {
      const t = build([claimable, nothing, settled])
      const claim = makeClaim()
      t.claims.set('a1', [claim])

      await expect(t.service.sync(ACCOUNT)).resolves.toBe(1)

      expect(t.gateway.listAddresses).toHaveBeenCalledWith(ACCOUNT, { refresh: true })
      expect(t.gateway.claim).toHaveBeenCalledTimes(1)
      expect(t.gateway.claim).toHaveBeenCalledWith('a1', ACCOUNT)
      expect(t.repo.save).toHaveBeenCalledTimes(1)
      expect(t.store.get('onchain-deposit:d1')).toMatchObject({
        id: 'onchain-deposit:d1', direction: 'receive', method: 'onchain', protocol: 'onchain', status: 'settled', accountId: ACCOUNT,
        amount: sat(500), createdAt: 5_000, completedAt: 5_000, metadata: { address: claim.address, addressId: 'a1' },
      })
      expect(all).toEqual([
        {
          type: 'receive:settled',
          payload: {
            requestId: 'onchain-deposit:d1', amount: 500, accountId: ACCOUNT, method: 'onchain', isSwapStep: false,
            metadata: { address: claim.address, addressId: 'a1' },
          },
        },
        { type: 'transactions:changed', payload: { reason: 'onchain-deposit', txId: 'onchain-deposit:d1' } },
      ])
    })

    it('a second sync with the same claim ids records nothing and counts 0', async () => {
      const t = build([claimable])
      t.claims.set('a1', [makeClaim()])
      await t.service.sync(ACCOUNT)
      all.length = 0

      await expect(t.service.sync(ACCOUNT)).resolves.toBe(0)
      expect(t.repo.save).toHaveBeenCalledTimes(1)
      expect(all).toEqual([])
    })

    it('two deposits claimed on the same address give two transactions and two events', async () => {
      const t = build([claimable])
      t.claims.set('a1', [makeClaim({ depositId: 'd1' }), makeClaim({ depositId: 'd2', amount: sat(700) })])

      await expect(t.service.sync(ACCOUNT)).resolves.toBe(2)
      expect([...t.store.keys()]).toEqual(['onchain-deposit:d1', 'onchain-deposit:d2'])
      expect(events.map((e) => e.type === 'receive:settled' && e.payload.amount)).toEqual([500, 700])
    })

    it('returns 0 when nothing is claimable', async () => {
      const t = build([nothing, settled])
      await expect(t.service.sync(ACCOUNT)).resolves.toBe(0)
      expect(t.gateway.claim).not.toHaveBeenCalled()
    })

    it('a failing save emits no event', async () => {
      const t = build([claimable])
      t.claims.set('a1', [makeClaim()])
      t.repo.save.mockRejectedValueOnce(new Error('disk full'))

      await expect(t.service.sync(ACCOUNT)).rejects.toThrow('disk full')
      expect(all).toEqual([])
    })
  })

  describe('sync: backfill, dedupe, account filter, single-flight', () => {
    const claimable = makeAddress({ id: 'a1', receivedSats: 500n })
    const other = { accountId: 'other-acct' }

    it('records claims reported by listClaims even when no address is claimable (closed-app recovery)', async () => {
      const t = build([])
      t.listed.push(makeClaim({ depositId: 'd1' }), makeClaim({ depositId: 'd2', amount: sat(7) }))

      await expect(t.service.sync(ACCOUNT)).resolves.toBe(2)
      expect(t.gateway.listClaims).toHaveBeenCalledWith(ACCOUNT)
      expect(t.gateway.claim).not.toHaveBeenCalled()
      expect([...t.store.keys()]).toEqual(['onchain-deposit:d1', 'onchain-deposit:d2'])
    })

    it('a deposit present in both listClaims and the claim() result is counted once', async () => {
      const t = build([claimable])
      t.listed.push(makeClaim({ depositId: 'd1' }))
      t.claims.set('a1', [makeClaim({ depositId: 'd1' }), makeClaim({ depositId: 'd2' })])

      await expect(t.service.sync(ACCOUNT)).resolves.toBe(2)
      expect(t.repo.save).toHaveBeenCalledTimes(2)
      expect(events).toHaveLength(2)
    })

    it('ignores claims of other accounts in both the backfill and the claim() result, but not in the callback', async () => {
      const t = build([claimable])
      t.listed.push(makeClaim({ depositId: 'x1', ...other }), makeClaim({ depositId: 'd2' }))
      t.claims.set('a1', [makeClaim({ depositId: 'x3', ...other })])

      await expect(t.service.sync(ACCOUNT)).resolves.toBe(1)
      expect([...t.store.keys()]).toEqual(['onchain-deposit:d2'])

      t.service.start()
      t.handlers[0](makeClaim({ depositId: 'x4', ...other }))
      await vi.waitFor(() => expect(t.store.has('onchain-deposit:x4')).toBe(true))
    })

    it('sync and the callback delivering the same depositId concurrently save and emit once', async () => {
      const t = build([], { saveDelayMs: 20 })
      const claim = makeClaim()
      t.listed.push(claim)
      t.service.start()

      t.handlers[0](claim)
      await t.service.sync(ACCOUNT)
      await sleep(40)

      expect(t.repo.save).toHaveBeenCalledTimes(1)
      expect(events).toHaveLength(1)
      expect(all.filter((e) => e.type === 'transactions:changed')).toHaveLength(1)
    })

    it('two concurrent syncs save once; the counts add up to 1', async () => {
      const t = build([], { saveDelayMs: 20 })
      t.listed.push(makeClaim())

      const counts = await Promise.all([t.service.sync(ACCOUNT), t.service.sync(ACCOUNT)])
      expect(counts.reduce((a, b) => a + b, 0)).toBe(1)
      expect(t.repo.save).toHaveBeenCalledTimes(1)
      expect(events).toHaveLength(1)
    })

    it('concurrent syncs are serialized: gateway.claim runs once per address', async () => {
      const t = build([claimable], { claimMarksClaimed: true })
      t.claims.set('a1', [makeClaim()])

      const counts = await Promise.all([t.service.sync(ACCOUNT), t.service.sync(ACCOUNT)])
      expect(t.gateway.claim).toHaveBeenCalledTimes(1)
      expect(counts.reduce((a, b) => a + b, 0)).toBe(1)
    })

    it('a failed save clears the in-flight entry so a retry saves', async () => {
      const t = build([])
      t.listed.push(makeClaim())
      t.repo.save.mockRejectedValueOnce(new Error('disk full'))

      await expect(t.service.sync(ACCOUNT)).rejects.toThrow('disk full')
      await expect(t.service.sync(ACCOUNT)).resolves.toBe(1)
      expect(t.repo.save).toHaveBeenCalledTimes(2)
      expect(events).toHaveLength(1)
    })

    it('a throwing event handler keeps the saved transaction, does not reject and still counts', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      eventBus.on('receive:settled', () => { throw new Error('handler boom') })
      const t = build([])
      t.listed.push(makeClaim())

      await expect(t.service.sync(ACCOUNT)).resolves.toBe(1)
      expect(t.store.has('onchain-deposit:d1')).toBe(true)
      expect(errorSpy).toHaveBeenCalled()
      errorSpy.mockRestore()
    })
  })

  describe('start / stop', () => {
    it('subscribes once even when called twice and returns the same stop function', () => {
      const t = build()
      const stop1 = t.service.start()
      const stop2 = t.service.start()
      expect(t.gateway.onClaimed).toHaveBeenCalledTimes(1)
      expect(stop2).toBe(stop1)
    })

    it('records a claim delivered through the callback (tx + event)', async () => {
      const t = build()
      t.service.start()
      t.handlers[0](makeClaim())

      await vi.waitFor(() => expect(events).toHaveLength(1))
      expect(t.repo.save).toHaveBeenCalledTimes(1)
      expect(t.store.has('onchain-deposit:d1')).toBe(true)
    })

    it('a callback claim that already exists is not recorded again', async () => {
      const t = build()
      t.service.start()
      t.handlers[0](makeClaim())
      await vi.waitFor(() => expect(events).toHaveLength(1))
      t.handlers[0](makeClaim())
      await sleep(10)
      expect(t.repo.save).toHaveBeenCalledTimes(1)
      expect(events).toHaveLength(1)
    })

    it('a failing save in the callback neither throws nor emits', async () => {
      const t = build()
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      t.repo.save.mockRejectedValueOnce(new Error('disk full'))
      t.service.start()

      expect(() => t.handlers[0](makeClaim())).not.toThrow()
      await vi.waitFor(() => expect(t.repo.save).toHaveBeenCalledTimes(1))
      await sleep(10)
      expect(all).toEqual([])
      errorSpy.mockRestore()
    })

    it('stop is idempotent: the gateway unsubscribe is called once', () => {
      const t = build()
      const stop = t.service.start()
      stop()
      stop()
      expect(t.unsubscribe).toHaveBeenCalledTimes(1)
    })

    it('start after stop subscribes again', () => {
      const t = build()
      t.service.start()()
      t.service.start()
      expect(t.gateway.onClaimed).toHaveBeenCalledTimes(2)
    })

    it('stop unsubscribes from the gateway', () => {
      const t = build()
      t.service.start()()
      expect(t.unsubscribe).toHaveBeenCalledTimes(1)
    })
  })
})
