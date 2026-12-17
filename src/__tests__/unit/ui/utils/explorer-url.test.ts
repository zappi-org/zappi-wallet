import { describe, expect, it } from 'vitest'
import { explorerTxUrl, swapOutExplorerNetwork } from '@/ui/utils/explorer-url'

const TXID = 'ab'.repeat(32)

describe('explorerTxUrl', () => {
  it('builds mempool.space urls per network', () => {
    expect(explorerTxUrl('mainnet', TXID)).toBe(`https://mempool.space/tx/${TXID}`)
    expect(explorerTxUrl('testnet', TXID)).toBe(`https://mempool.space/testnet/tx/${TXID}`)
    expect(explorerTxUrl('signet', TXID)).toBe(`https://mempool.space/signet/tx/${TXID}`)
  })
  it('has no explorer on regtest', () => {
    expect(explorerTxUrl('regtest', TXID)).toBeNull()
  })
  it('rejects anything that is not a 64-hex txid', () => {
    for (const bad of ['', 'abc', 'zz'.repeat(32), `${TXID}00`, `${TXID.slice(0, 63)}`, `${TXID}/../x`]) {
      expect(explorerTxUrl('mainnet', bad)).toBeNull()
    }
  })
})

describe('swapOutExplorerNetwork', () => {
  it('defaults to mainnet, accepts known networks, rejects unknown', () => {
    expect(swapOutExplorerNetwork(undefined)).toBe('mainnet')
    expect(swapOutExplorerNetwork('')).toBe('mainnet')
    expect(swapOutExplorerNetwork('signet')).toBe('signet')
    expect(swapOutExplorerNetwork('regtest')).toBe('regtest')
    expect(swapOutExplorerNetwork('liquid')).toBeNull()
    expect(swapOutExplorerNetwork('toString')).toBeNull()
  })
})
