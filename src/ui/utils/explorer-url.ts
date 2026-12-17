export type ExplorerNetwork = 'mainnet' | 'testnet' | 'signet' | 'regtest'

const EXPLORER_BASE: Record<ExplorerNetwork, string | null> = {
  mainnet: 'https://mempool.space/tx/',
  testnet: 'https://mempool.space/testnet/tx/',
  signet: 'https://mempool.space/signet/tx/',
  regtest: null,
}

const TXID = /^[0-9a-fA-F]{64}$/

/** Block-explorer page for a transaction; null when the network has no public explorer or the id is malformed. */
export function explorerTxUrl(network: ExplorerNetwork, txid: string): string | null {
  const base = EXPLORER_BASE[network]
  if (!base || !TXID.test(txid)) return null
  return `${base}${txid.toLowerCase()}`
}

/**
 * The network the swap-out feature runs on: the same VITE_SWAP_OUT_NETWORK the composition root reads
 * (unset means mainnet). An unrecognised value yields null, so no link is offered.
 */
export function swapOutExplorerNetwork(
  value: string | undefined = import.meta.env.VITE_SWAP_OUT_NETWORK,
): ExplorerNetwork | null {
  if (value === undefined || value === '') return 'mainnet'
  return Object.hasOwn(EXPLORER_BASE, value) ? (value as ExplorerNetwork) : null
}
