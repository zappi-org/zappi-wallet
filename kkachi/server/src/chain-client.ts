/**
 * [shell] Chain lookups over an Esplora-compatible HTTP API (mempool.space,
 * blockstream.info, or a self-hosted electrs/esplora). Read-only; the server
 * only asks "is this script hash / txid on chain, and how deep".
 */

import { isWatchTarget } from 'kkachi/protocol'
import type { ChainTx, ChainTxStatus } from './core.ts'

export interface ChainClient {
  tipHeight(): Promise<number>
  /** Transactions touching a script hash, mempool included. */
  scripthashTxs(scripthash: string): Promise<ChainTx[]>
  /**
   * Status of a txid, or `undefined` when the API answers 404. mempool.space
   * instead answers `{confirmed:false}` for an unknown txid, so callers must
   * not read "unconfirmed" as "seen" (payout watches only act on confirmed).
   */
  txStatus(txid: string): Promise<ChainTxStatus | undefined>
}

export type ChainClientOptions = {
  fetch?: typeof fetch
  timeoutMs?: number
}

function toStatus(value: unknown): ChainTxStatus {
  if (typeof value !== 'object' || value === null) throw new Error('chain: malformed status')
  const { confirmed, block_height } = value as { confirmed?: unknown; block_height?: unknown }
  if (typeof confirmed !== 'boolean') throw new Error('chain: malformed status')
  return typeof block_height === 'number' ? { confirmed, block_height } : { confirmed }
}

export function createEsploraClient(baseUrl: string, options: ChainClientOptions = {}): ChainClient {
  const base = baseUrl.replace(/\/+$/, '')
  const doFetch = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? 10_000

  async function get(path: string): Promise<Response> {
    return doFetch(`${base}${path}`, { signal: AbortSignal.timeout(timeoutMs) })
  }

  async function ok(path: string): Promise<Response> {
    const res = await get(path)
    if (!res.ok) throw new Error(`chain: ${path.split('/')[1]} responded ${res.status}`)
    return res
  }

  function requireTarget(value: string): void {
    if (!isWatchTarget(value)) throw new TypeError('chain: id must be 64 lowercase hex chars')
  }

  return {
    async tipHeight() {
      const text = (await (await ok('/blocks/tip/height')).text()).trim()
      const height = Number(text)
      if (!Number.isInteger(height) || height < 0) throw new Error('chain: malformed tip height')
      return height
    },

    async scripthashTxs(scripthash) {
      requireTarget(scripthash)
      const body: unknown = await (await ok(`/scripthash/${scripthash}/txs`)).json()
      if (!Array.isArray(body)) throw new Error('chain: malformed transaction list')
      return body.map((tx: { txid?: unknown; status?: unknown }) => {
        if (typeof tx?.txid !== 'string') throw new Error('chain: malformed transaction')
        return { txid: tx.txid, status: toStatus(tx.status) }
      })
    },

    async txStatus(txid) {
      requireTarget(txid)
      const res = await get(`/tx/${txid}/status`)
      if (res.status === 404) return undefined
      if (!res.ok) throw new Error(`chain: tx status responded ${res.status}`)
      return toStatus(await res.json())
    },
  }
}
