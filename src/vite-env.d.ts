/// <reference types="vite/client" />

declare const __APP_VERSION__: string
declare const __APP_COMMIT__: string
declare const __ZAPPI_CHANNEL__: 'main' | 'staging' | 'nightly'
declare const __ZAPPI_INVITE_CODES__: readonly string[]

interface ImportMetaEnv {
  /** Comma-separated onchain networks override (mainnet/regtest). Ignored in prod builds; an unknown/empty token ignores the whole override. */
  readonly VITE_ZAPPI_ONCHAIN_NETWORKS?: string
}
