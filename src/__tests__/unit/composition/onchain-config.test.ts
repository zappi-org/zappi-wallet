import { describe, expect, it } from 'vitest'
import { resolveOnchainNetworks } from '@/composition/onchain-config'

const PROD_DEFAULT = ['mainnet']
const DEV_DEFAULT = ['mainnet', 'regtest']

describe('resolveOnchainNetworks', () => {
  it.each([
    [true, PROD_DEFAULT],
    [false, DEV_DEFAULT],
  ])('prod=%s without an override uses the default', (prod, expected) => {
    expect(resolveOnchainNetworks({ prod })).toStrictEqual(expected)
    expect(resolveOnchainNetworks({ prod, override: undefined })).toStrictEqual(expected)
  })

  // [name, override, networks]: a valid override wins in both prod and non-prod
  const VALID: [string, string, string[]][] = [
    ['mainnet only', 'mainnet', ['mainnet']],
    ['regtest only', 'regtest', ['regtest']],
    ['both, order kept', 'regtest,mainnet', ['regtest', 'mainnet']],
    ['trimmed and case-insensitive', ' MainNet , REGTEST ', ['mainnet', 'regtest']],
    ['duplicates removed', 'mainnet,regtest,MAINNET', ['mainnet', 'regtest']],
  ]
  it.each(VALID)('override %s', (_name, override, expected) => {
    for (const prod of [true, false]) {
      expect(resolveOnchainNetworks({ prod, override })).toStrictEqual(expected)
    }
  })

  // an empty or partly unknown override is ignored as a whole
  const IGNORED: [string, string][] = [
    ['empty', ''],
    ['whitespace', '   '],
    ['unknown network', 'testnet'],
    ['signet', 'signet'],
    ['valid and unknown mixed', 'mainnet,testnet'],
    ['unknown first', 'tb1,regtest'],
  ]
  it.each(IGNORED)('ignores an override that is %s', (_name, override) => {
    expect(resolveOnchainNetworks({ prod: true, override })).toStrictEqual(PROD_DEFAULT)
    expect(resolveOnchainNetworks({ prod: false, override })).toStrictEqual(DEV_DEFAULT)
  })
})
