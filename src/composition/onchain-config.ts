import type { BitcoinNetwork } from '@/core/domain/bitcoin-address'

const PROD_NETWORKS: readonly BitcoinNetwork[] = Object.freeze(['mainnet'])
const DEV_NETWORKS: readonly BitcoinNetwork[] = Object.freeze(['mainnet', 'regtest'])
const KNOWN_NETWORKS: readonly BitcoinNetwork[] = ['mainnet', 'regtest']

/**
 * Build-network policy: prod is mainnet only, dev/test may also use regtest.
 * An override is ignored as a whole when any token is unknown or empty, so a
 * typo can never silently disable a network.
 */
export function resolveOnchainNetworks(input: {
  prod: boolean
  override?: string
}): readonly BitcoinNetwork[] {
  const fallback = input.prod ? PROD_NETWORKS : DEV_NETWORKS
  // Vite bakes .env into prod builds; a stray dev override must never enable regtest there.
  if (input.prod || input.override === undefined) return fallback

  const tokens = input.override
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token !== '')
  if (tokens.length === 0) return fallback
  if (!tokens.every((token) => (KNOWN_NETWORKS as readonly string[]).includes(token))) {
    return fallback
  }
  return [...new Set(tokens as BitcoinNetwork[])]
}
