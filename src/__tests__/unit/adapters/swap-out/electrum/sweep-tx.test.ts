import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { Transaction } from '@scure/btc-signer'
import { buildSweepTx, estimateSweepVsize } from '@/adapters/swap-out/electrum/sweep-tx'
import type { PayoutNetwork } from '@/adapters/swap-out/electrum/network'

interface ClaimTxVector {
  network: PayoutNetwork
  funding_txid: string
  outpoint_n: number
  funding_value: number
  redeem_script: string
  claim_privkey: string
  preimage: string
  locktime: number
  dest_address: string
  dest_value: number
  nsequence: number
  claim_tx_hex: string
  claim_tx_txid: string
}

interface Vectors {
  claim_tx: ClaimTxVector
}

const vectors: Vectors = JSON.parse(
  readFileSync('src/__tests__/fixtures/swap-out/vectors.json', 'utf8'),
)

const claim = vectors.claim_tx

function build(patch: Partial<Parameters<typeof buildSweepTx>[0]> = {}) {
  return buildSweepTx({
    fundingTxId: claim.funding_txid,
    fundingVout: claim.outpoint_n,
    fundingValue: claim.funding_value,
    script: hexToBytes(claim.redeem_script),
    secret: hexToBytes(claim.preimage),
    claimSecretKey: hexToBytes(claim.claim_privkey),
    destination: claim.dest_address,
    fee: claim.funding_value - claim.dest_value,
    maxFee: claim.funding_value - claim.dest_value,
    fundingConfirmations: 1,
    network: claim.network,
    ...patch,
  })
}

describe('sweep transaction', () => {
  it('matches the vector byte for byte', () => {
    const tx = build()
    expect(tx.hex).toBe(claim.claim_tx_hex)
    expect(tx.txid).toBe(claim.claim_tx_txid)
    expect(Math.abs(tx.vsize - 136)).toBeLessThanOrEqual(1)
  })

  it('refuses to build a dust output', () => {
    expect(() => build({ fee: claim.funding_value - 329 })).toThrow()
  })

  it('refuses a zero fee', () => {
    expect(() => build({ fee: 0 })).toThrow()
  })

  it('refuses unconfirmed funding', () => {
    expect(() => build({ fundingConfirmations: 0 })).toThrow()
  })

  it('refuses a fee above the maximum', () => {
    expect(() => build({ maxFee: claim.funding_value - claim.dest_value - 1 })).toThrow()
  })

  it('refuses a short secret', () => {
    expect(() => build({ secret: hexToBytes(claim.preimage).slice(0, 31) })).toThrow()
  })

  it('refuses a secret that does not match the script', () => {
    expect(() => build({ secret: hexToBytes('22'.repeat(32)) })).toThrow()
  })

  it('refuses a claim key that does not match the script', () => {
    expect(() => build({ claimSecretKey: hexToBytes('44'.repeat(32)) })).toThrow()
  })

  it('refuses a script that is not a payout script', () => {
    expect(() => build({ script: new Uint8Array([0x51]) })).toThrow()
  })
})

describe('sweep transaction to mainnet segwit and taproot destinations', () => {
  const SEGWIT = 'bc1q50rtrmj2f8vl9tem8qpfw36ylw5jg9j29e5za5'
  const TAPROOT = 'bc1pw53jtgez0wf69n06fchp0ctk48620zdscnrj8heh86wykp9mv20qya3c8w'
  const scriptHex = (address: string) => (address === SEGWIT ? '0014' : '5120')

  it.each([
    ['bc1q', SEGWIT, 22, 136],
    ['bc1p', TAPROOT, 34, 148],
  ])('pays a %s destination with a %i byte output script', (_type, address, scriptLength, vsize) => {
    for (const destination of [address, address.toUpperCase()]) {
      const tx = build({ destination, network: 'mainnet' })
      const out = Transaction.fromRaw(hexToBytes(tx.hex), { allowUnknownOutputs: true }).getOutput(0)
      expect(bytesToHex(out.script!)).toMatch(new RegExp(`^${scriptHex(address)}[0-9a-f]+$`))
      expect(out.script!.length).toBe(scriptLength)
      expect(estimateSweepVsize(destination, 'mainnet')).toBe(vsize)
      expect(Math.abs(tx.vsize - vsize)).toBeLessThanOrEqual(1)
    }
  })

  it('rejects a mainnet address on testnet', () => {
    expect(() => estimateSweepVsize(TAPROOT, 'testnet')).toThrow()
  })
})
