import type { ExternalMnemonicRecoveryProgress } from '@/core/ports/driven/external-mnemonic-recovery.port'

export interface ExternalWalletRecoveryReport {
  recovered: number
  failed: number
  scannedMints: number
  recoveredMintUrls: string[]
  discoveredMintUrls: string[]
  trustedMintUrls: string[]
  failedMints: { mintUrl: string; error: string }[]
  /** Contacts restored from the backup of the same phrase. Absent when this build has no backup. A failure here does not fail the recovery. */
  contacts?: { restored: number; error?: string }
}

export interface ExternalWalletRecoveryUseCase {
  recoverFromMnemonic(params: {
    mnemonic: string
    currentMintUrls: string[]
    onProgress?: (progress: ExternalMnemonicRecoveryProgress) => void
  }): Promise<ExternalWalletRecoveryReport>
}
