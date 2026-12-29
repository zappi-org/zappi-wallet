import { describe, expect, it, vi } from 'vitest'
import { sat } from '@/core/domain/amount'
import type { EventBus } from '@/core/events/event-bus'
import type { AccountBackupUseCase } from '@/core/ports/driving/account-backup.usecase'
import type { ExternalMnemonicMintDiscoveryPort } from '@/core/ports/driven/external-mnemonic-mint-discovery.port'
import type { ExternalMnemonicRecoveryPort } from '@/core/ports/driven/external-mnemonic-recovery.port'
import type { RecoveredTokenReceiver } from '@/core/ports/driven/recovered-token-receiver.port'
import type { TrustedAccountStore } from '@/core/ports/driven/trusted-account-store.port'
import { ExternalWalletRecoveryService } from '@/core/services/external-wallet-recovery.service'

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

describe('ExternalWalletRecoveryService', () => {
  it('discovers mint URLs, recovers tokens, receives them into the current wallet, and trusts only successful mints', async () => {
    const mintDiscovery: ExternalMnemonicMintDiscoveryPort = {
      discoverMintUrls: vi.fn().mockResolvedValue({
        mintUrls: ['https://old.mint/', 'https://current.mint'],
        discoveredMints: [],
        failedSources: [],
      }),
    }
    const mnemonicRecovery: ExternalMnemonicRecoveryPort = {
      recoverTokens: vi.fn().mockResolvedValue({
        tokens: [
          { mintUrl: 'https://current.mint', token: 'cashuAcurrent', amount: 100, proofCount: 1 },
          { mintUrl: 'https://old.mint', token: 'cashuAold', amount: 50, proofCount: 1 },
        ],
        scannedMints: 2,
        failedMints: [{ mintUrl: 'https://dead.mint', error: 'offline' }],
      }),
    }
    const tokenReceiver: RecoveredTokenReceiver = {
      receiveRecoveredToken: vi.fn()
        .mockResolvedValueOnce({ success: true, amount: sat(100) })
        .mockResolvedValueOnce({ success: false, error: 'spent' }),
    }
    const trustedAccounts: TrustedAccountStore = {
      getTrustedAccounts: vi.fn().mockResolvedValue(['https://current.mint']),
      addTrustedAccount: vi.fn().mockResolvedValue(['https://current.mint']),
    }
    const eventBus = { emit: vi.fn() } as unknown as EventBus
    const service = new ExternalWalletRecoveryService(
      mintDiscovery,
      mnemonicRecovery,
      tokenReceiver,
      trustedAccounts,
      eventBus,
    )

    const report = await service.recoverFromMnemonic({
      mnemonic: MNEMONIC,
      currentMintUrls: ['https://current.mint'],
    })

    expect(mintDiscovery.discoverMintUrls).toHaveBeenCalledWith({ mnemonic: MNEMONIC })
    expect(mnemonicRecovery.recoverTokens).toHaveBeenCalledWith({
      mnemonic: MNEMONIC,
      mintUrls: ['https://current.mint', 'https://old.mint'],
      onProgress: undefined,
    })
    expect(tokenReceiver.receiveRecoveredToken).toHaveBeenNthCalledWith(1, 'cashuAcurrent')
    expect(tokenReceiver.receiveRecoveredToken).toHaveBeenNthCalledWith(2, 'cashuAold')
    expect(trustedAccounts.addTrustedAccount).toHaveBeenCalledOnce()
    expect(trustedAccounts.addTrustedAccount).toHaveBeenCalledWith('https://current.mint')
    expect(report).toEqual({
      recovered: 100,
      failed: 2,
      scannedMints: 2,
      recoveredMintUrls: ['https://current.mint'],
      discoveredMintUrls: ['https://old.mint', 'https://current.mint'],
      trustedMintUrls: ['https://current.mint'],
      failedMints: [{ mintUrl: 'https://dead.mint', error: 'offline' }],
    })
    expect(eventBus.emit).toHaveBeenCalledWith({
      type: 'recovery:completed',
      payload: { moduleId: 'cashu', recovered: 100, failed: 2 },
    })
  })

  describe('contacts from the same phrase', () => {
    const build = (accountBackup?: AccountBackupUseCase) =>
      new ExternalWalletRecoveryService(
        { discoverMintUrls: vi.fn().mockResolvedValue({ mintUrls: [], discoveredMints: [], failedSources: [] }) },
        { recoverTokens: vi.fn().mockResolvedValue({ tokens: [], scannedMints: 0, failedMints: [] }) },
        { receiveRecoveredToken: vi.fn() },
        { getTrustedAccounts: vi.fn().mockResolvedValue([]), addTrustedAccount: vi.fn().mockResolvedValue([]) },
        { emit: vi.fn() } as unknown as EventBus,
        accountBackup,
      )
    const backup = (restoreFrom: AccountBackupUseCase['restoreFrom']): AccountBackupUseCase => ({
      backupNow: vi.fn(),
      restore: vi.fn(),
      restoreFrom,
    })
    const run = (service: ExternalWalletRecoveryService) => service.recoverFromMnemonic({ mnemonic: MNEMONIC, currentMintUrls: [] })

    it('restores them and reports how many', async () => {
      const restoreFrom = vi.fn().mockResolvedValue({ ok: true, value: { found: true, contacts: 3, relations: 0 } })

      const report = await run(build(backup(restoreFrom)))

      expect(restoreFrom).toHaveBeenCalledWith(MNEMONIC)
      expect(report.contacts).toEqual({ restored: 3 })
    })

    it('keeps the recovery when the contacts could not be restored, and says why', async () => {
      const refused = await run(build(backup(vi.fn().mockResolvedValue({ ok: false, error: 'unavailable' }))))
      const threw = await run(build(backup(vi.fn().mockRejectedValue(new Error('disk')))))

      expect(refused.contacts).toEqual({ restored: 0, error: 'unavailable' })
      expect(threw.contacts).toEqual({ restored: 0, error: 'failed' })
      expect(threw.recovered).toBe(0)
    })

    it('keeps the ecash that was recovered, its event and the trusted mint when the contacts fail', async () => {
      const emit = vi.fn()
      const receive = vi.fn().mockResolvedValue({ success: true, amount: sat(70) })
      const add = vi.fn().mockResolvedValue(['https://m'])
      const service = new ExternalWalletRecoveryService(
        { discoverMintUrls: vi.fn().mockResolvedValue({ mintUrls: ['https://m'], discoveredMints: [], failedSources: [] }) },
        { recoverTokens: vi.fn().mockResolvedValue({ tokens: [{ mintUrl: 'https://m', token: 'cashuA', amount: 70, proofCount: 1 }], scannedMints: 1, failedMints: [] }) },
        { receiveRecoveredToken: receive },
        { getTrustedAccounts: vi.fn().mockResolvedValue([]), addTrustedAccount: add },
        { emit } as unknown as EventBus,
        backup(vi.fn().mockRejectedValue(new Error('disk'))),
      )

      const report = await run(service)

      expect(report).toMatchObject({ recovered: 70, failed: 0, contacts: { restored: 0, error: 'failed' } })
      expect(add).toHaveBeenCalledWith('https://m')
      expect(emit).toHaveBeenCalledWith({ type: 'recovery:completed', payload: { moduleId: 'cashu', recovered: 70, failed: 0 } })
    })

    it('restores the contacts after the ecash, so a slow or failing backup read never holds the ecash back', async () => {
      const receive = vi.fn().mockResolvedValue({ success: true, amount: sat(1) })
      const restoreFrom = vi.fn().mockResolvedValue({ ok: true, value: { found: false, contacts: 0, relations: 0 } })
      const service = new ExternalWalletRecoveryService(
        { discoverMintUrls: vi.fn().mockResolvedValue({ mintUrls: [], discoveredMints: [], failedSources: [] }) },
        { recoverTokens: vi.fn().mockResolvedValue({ tokens: [{ mintUrl: 'https://m', token: 'cashuA', amount: 1, proofCount: 1 }], scannedMints: 1, failedMints: [] }) },
        { receiveRecoveredToken: receive },
        { getTrustedAccounts: vi.fn().mockResolvedValue([]), addTrustedAccount: vi.fn().mockResolvedValue([]) },
        { emit: vi.fn() } as unknown as EventBus,
        backup(restoreFrom),
      )

      await run(service)

      expect(receive.mock.invocationCallOrder[0]).toBeLessThan(restoreFrom.mock.invocationCallOrder[0])
    })

    it('leaves `contacts` out when there is no backup service', async () => {
      expect('contacts' in (await run(build()))).toBe(false)
    })
  })
})
