import { describe, it, expect } from 'vitest'
import { amount, sat } from '@/core/domain/amount'
import type { Amount } from '@/core/domain/amount'
import {
  buildOnchainDepositTransaction,
  claimableSats,
  isAddressExpired,
  isAddressUsed,
  ONCHAIN_ADDRESS_MIN_REMAINING_MS,
  onchainDepositTxId,
  pickReusableAddress,
} from '@/core/domain/onchain-deposit'
import type { OnchainDepositAddress } from '@/core/domain/onchain-deposit'

const NOW = 1_000_000
const ACCOUNT = 'acct-1'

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

describe('claimableSats', () => {
  it.each<[string, bigint, bigint, bigint]>([
    ['nothing received', 0n, 0n, 0n],
    ['received, nothing claimed', 500n, 0n, 500n],
    ['partly claimed', 500n, 200n, 300n],
    ['fully claimed', 500n, 500n, 0n],
    ['claimed above received clamps to 0', 100n, 500n, 0n],
  ])('%s', (_name, received, claimed, expected) => {
    expect(claimableSats(makeAddress({ receivedSats: received, claimedSats: claimed }))).toBe(expected)
  })
})

describe('isAddressUsed', () => {
  it.each<[bigint, boolean]>([[0n, false], [1n, true], [10n ** 15n, true]])('received %s => %s', (received, used) => {
    expect(isAddressUsed(makeAddress({ receivedSats: received }))).toBe(used)
  })

  it('a fully claimed address is still used', () => {
    expect(isAddressUsed(makeAddress({ receivedSats: 5n, claimedSats: 5n }))).toBe(true)
  })
})

describe('isAddressExpired', () => {
  it.each<[string, number | null, boolean]>([
    ['never expires', null, false],
    ['expires in the future', NOW + 1, false],
    ['expires exactly now', NOW, true],
    ['expired in the past', NOW - 1, true],
  ])('%s', (_name, expiresAt, expired) => {
    expect(isAddressExpired(makeAddress({ expiresAt }), NOW)).toBe(expired)
  })
})

describe('pickReusableAddress', () => {
  const H = ONCHAIN_ADDRESS_MIN_REMAINING_MS
  it('the minimum remaining lifetime is one hour', () => {
    expect(H).toBe(60 * 60 * 1000)
  })

  const pick = (list: readonly OnchainDepositAddress[], accountId = ACCOUNT) => pickReusableAddress(list, accountId, NOW)?.id

  it.each<[string, OnchainDepositAddress[], string | undefined]>([
    ['empty list', [], undefined],
    ['single unused unexpired', [makeAddress()], 'a1'],
    ['oldest unused wins', [makeAddress({ id: 'new', createdAt: 3_000 }), makeAddress({ id: 'old', createdAt: 1_000 }), makeAddress({ id: 'mid', createdAt: 2_000 })], 'old'],
    ['used address is never returned (privacy)', [makeAddress({ receivedSats: 1n })], undefined],
    ['used and fully claimed is never returned', [makeAddress({ receivedSats: 1n, claimedSats: 1n })], undefined],
    ['expired address is skipped', [makeAddress({ expiresAt: NOW })], undefined],
    ['used old address is skipped for a newer unused one', [makeAddress({ id: 'old', createdAt: 1, receivedSats: 9n }), makeAddress({ id: 'new', createdAt: 2 })], 'new'],
    ['expired old address is skipped for a newer unused one', [makeAddress({ id: 'old', createdAt: 1, expiresAt: NOW - 1 }), makeAddress({ id: 'new', createdAt: 2 })], 'new'],
    ['address of another account is ignored', [makeAddress({ accountId: 'other' })], undefined],
    ['tie on createdAt picks the lower id', [makeAddress({ id: 'b', createdAt: 5 }), makeAddress({ id: 'a', createdAt: 5 })], 'a'],
    ['null expiry is reusable', [makeAddress({ expiresAt: null })], 'a1'],
    ['exactly the minimum remaining lifetime is reusable', [makeAddress({ expiresAt: NOW + H })], 'a1'],
    ['1 ms below the minimum remaining lifetime is not', [makeAddress({ expiresAt: NOW + H - 1 })], undefined],
    ['unexpired but about to expire is skipped for a newer long-lived one', [makeAddress({ id: 'old', createdAt: 1, expiresAt: NOW + 1 }), makeAddress({ id: 'new', createdAt: 2, expiresAt: NOW + 2 * H })], 'new'],
  ])('%s', (_name, list, expectedId) => {
    expect(pick(list)).toBe(expectedId)
  })

  it('returns the very element of the input', () => {
    const list = [makeAddress()]
    expect(pickReusableAddress(list, ACCOUNT, NOW)).toBe(list[0])
  })

  it('does not mutate or reorder the input', () => {
    const list = Object.freeze([makeAddress({ id: 'b', createdAt: 2 }), makeAddress({ id: 'a', createdAt: 1 })])
    expect(() => pickReusableAddress(list, ACCOUNT, NOW)).not.toThrow()
    expect(list.map((a) => a.id)).toEqual(['b', 'a'])
  })
})

describe('onchainDepositTxId', () => {
  it('prefixes the claim id', () => {
    expect(onchainDepositTxId('claim-7')).toBe('onchain-deposit:claim-7')
  })
})

describe('buildOnchainDepositTransaction', () => {
  const base = { depositId: 'd1', accountId: ACCOUNT, address: 'bc1qxyz', addressId: 'a1', amount: sat(500), completedAt: 5_000 }

  it('builds exactly the settled onchain receive (no extra fields)', () => {
    expect(buildOnchainDepositTransaction(base)).toStrictEqual({
      id: 'onchain-deposit:d1',
      direction: 'receive',
      method: 'onchain',
      protocol: 'onchain',
      status: 'settled',
      createdAt: 5_000,
      completedAt: 5_000,
      amount: sat(500),
      accountId: ACCOUNT,
      metadata: { address: 'bc1qxyz', addressId: 'a1' },
    })
  })

  it.each<[string, Amount]>([
    ['msat unit', amount(500, 'msat')],
    ['usd unit', amount(500, 'usd')],
    ['zero', sat(0)],
    ['negative', sat(-1)],
  ])('throws RangeError for %s', (_name, bad) => {
    expect(() => buildOnchainDepositTransaction({ ...base, amount: bad })).toThrow(RangeError)
  })
})
