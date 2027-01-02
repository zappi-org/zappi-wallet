import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ProfileService } from '@/core/services/profile.service'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { SettingsRepository, WalletSettings } from '@/core/ports/driven/settings.repository.port'
import type { Nip05Resolver } from '@/core/ports/driven/nip05-resolver.port'
import type { NostrEvent } from '@/core/domain/nostr'

// ─── Fixtures ───

const PUBKEY = 'aabbccdd'

function makeEvent(kind: number, tags: string[][]): NostrEvent {
  return { id: 'e1', pubkey: PUBKEY, created_at: 1000, kind, tags, content: '', sig: 'sig' }
}

const DEFAULT_SETTINGS: WalletSettings = {
  mints: [],
  relays: [],
  autoLockEnabled: true,
  soundEnabled: true,
  expertModeEnabled: false,
  manualMintSelectionEnabled: false,
  balanceHidden: false,
}

// ─── Mocks ───

function createMocks() {
  const nostr: Pick<NostrGateway, 'publish' | 'publishSignedTo' | 'queryEvents' | 'getRelayStatus'> = {
    publishSignedTo: vi.fn().mockResolvedValue(undefined),
    publish: vi.fn().mockResolvedValue({ id: 'e1', pubkey: PUBKEY, created_at: 1000, kind: 0, tags: [], content: '', sig: 'sig' }),
    queryEvents: vi.fn().mockResolvedValue([]),
    getRelayStatus: vi.fn().mockReturnValue([{ url: 'wss://r.test', connected: true }]),
  }

  const settings: Pick<SettingsRepository, 'getSettings' | 'saveSettings'> = {
    getSettings: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
    saveSettings: vi.fn().mockResolvedValue(undefined),
  }

  const nip05: Nip05Resolver = {
    resolve: vi.fn().mockResolvedValue(null),
  }

  return { nostr, settings, nip05 }
}

// ─── Tests ───

describe('ProfileService', () => {
  let service: ProfileService
  let nostr: Pick<NostrGateway, 'publish' | 'publishSignedTo' | 'queryEvents' | 'getRelayStatus'>
  let settings: Pick<SettingsRepository, 'getSettings' | 'saveSettings'>
  let nip05: Nip05Resolver

  beforeEach(() => {
    const mocks = createMocks()
    nostr = mocks.nostr
    settings = mocks.settings
    nip05 = mocks.nip05
    service = new ProfileService(nostr, settings, nip05)
  })

  // ─── 발행 ───

  describe('deleteNutZapInfo', () => {
    it('asks for the deletion of the 10019 address and of each copy found', async () => {
      vi.mocked(nostr.queryEvents).mockResolvedValue([
        { ...makeEvent(10019, []), id: 'old1' },
        { ...makeEvent(10019, []), id: 'old2' },
      ])

      await service.deleteNutZapInfo(PUBKEY)

      expect(nostr.queryEvents).toHaveBeenCalledWith([expect.objectContaining({ kinds: [10019], authors: [PUBKEY] })])
      expect(nostr.publish).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          kind: 5,
          pubkey: PUBKEY,
          tags: [['a', `10019:${PUBKEY}:`], ['e', 'old1'], ['e', 'old2'], ['k', '10019']],
        }),
      )
    })

    it('still asks for the address when no copy is found', async () => {
      await service.deleteNutZapInfo(PUBKEY)

      expect(nostr.publish).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ kind: 5, tags: [['a', `10019:${PUBKEY}:`], ['k', '10019']] }),
      )
    })

    it('does not name an event of another author or another kind', async () => {
      vi.mocked(nostr.queryEvents).mockResolvedValue([
        { ...makeEvent(10019, []), id: 'mine' },
        { ...makeEvent(10019, []), id: 'theirs', pubkey: 'other' },
        { ...makeEvent(10002, []), id: 'relays' },
      ])

      await service.deleteNutZapInfo(PUBKEY)

      expect(nostr.publish).toHaveBeenCalledWith(
        expect.objectContaining({ tags: [['a', `10019:${PUBKEY}:`], ['e', 'mine'], ['k', '10019']] }),
      )
    })

    it('throws when no relay is connected, since a query then answers with nothing, and publishes nothing', async () => {
      vi.mocked(nostr.getRelayStatus).mockReturnValue([{ url: 'wss://r.test', connected: false }])

      await expect(service.deleteNutZapInfo(PUBKEY)).rejects.toThrow('No connected relays')
      expect(nostr.queryEvents).not.toHaveBeenCalled()
      expect(nostr.publish).not.toHaveBeenCalled()
    })

    it('throws when the relays cannot be asked, so the caller can try again, and publishes nothing', async () => {
      vi.mocked(nostr.queryEvents).mockRejectedValue(new Error('offline'))

      await expect(service.deleteNutZapInfo(PUBKEY)).rejects.toThrow('offline')
      expect(nostr.publish).not.toHaveBeenCalled()
    })
  })

  describe('publishRelayList', () => {
    it('builds and publishes kind:10002', async () => {
      await service.publishRelayList(PUBKEY, ['wss://r1.test'])

      expect(nostr.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 10002,
          tags: [['r', 'wss://r1.test']],
        }),
      )
    })
  })

  describe('discovery relays', () => {
    it('sends both relay lists to the discovery relays too, and nothing else', async () => {
      await service.publishAll(PUBKEY, [], ['wss://r.test'])

      expect(nostr.publishSignedTo).toHaveBeenCalledTimes(2)
      for (const [, relays] of vi.mocked(nostr.publishSignedTo).mock.calls) expect(relays).toEqual(['wss://purplepag.es'])
    })

    it('still succeeds when the discovery relays refuse', async () => {
      vi.mocked(nostr.publishSignedTo).mockRejectedValue(new Error('refused'))

      await expect(service.publishRelayList(PUBKEY, ['wss://r.test'])).resolves.toBeUndefined()
    })

    it('fails when my own relays take nothing, so the caller tries again', async () => {
      vi.mocked(nostr.publish).mockRejectedValue(new Error('Failed to publish to any relay'))

      await expect(service.publishRelayList(PUBKEY, ['wss://r.test'])).rejects.toThrow()
      expect(nostr.publishSignedTo).not.toHaveBeenCalled()
    })
  })

  describe('publishAll', () => {
    it('publishes the relay lists 10002 and 10050, and no 10019, so the mint list is not public', async () => {
      await service.publishAll(PUBKEY, ['https://mint.test'], ['wss://r.test'], '02abc')

      const kinds = vi.mocked(nostr.publish).mock.calls.map(([event]) => event.kind).sort()
      expect(kinds).toEqual([10002, 10050])
    })
  })

  // ─── 조회 ───

  describe('fetchNutZapInfo', () => {
    it('returns parsed NutZapInfo', async () => {
      vi.mocked(nostr.queryEvents).mockResolvedValue([
        makeEvent(10019, [
          ['mint', 'https://mint.test', 'sat'],
          ['pubkey', '02abc'],
        ]),
      ])

      const result = await service.fetchNutZapInfo(PUBKEY)

      expect(result?.mints).toEqual(['https://mint.test'])
      expect(result?.p2pkPubkey).toBe('02abc')
    })

    it('returns undefined when no events', async () => {
      const result = await service.fetchNutZapInfo(PUBKEY)
      expect(result).toBeUndefined()
    })
  })

  describe('fetchRelayList', () => {
    it('returns parsed relay list', async () => {
      vi.mocked(nostr.queryEvents).mockResolvedValue([
        makeEvent(10002, [['r', 'wss://r1.test'], ['r', 'wss://r2.test']]),
      ])

      const result = await service.fetchRelayList(PUBKEY)
      expect(result).toEqual(['wss://r1.test', 'wss://r2.test'])
    })

    it('returns empty array when no events', async () => {
      const result = await service.fetchRelayList(PUBKEY)
      expect(result).toEqual([])
    })
  })

  // ─── 설정 저장 ───

  describe('saveProfileSettings', () => {
    it('merges mints/relays into existing settings', async () => {
      await service.saveProfileSettings(['https://mint.test'], ['wss://r.test'])

      expect(settings.saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          mints: ['https://mint.test'],
          relays: ['wss://r.test'],
        }),
      )
    })
  })

  // ─── ZS relay 조회 ───

  describe('resolveRelaysFromNip05', () => {
    it('returns relays from NIP-05', async () => {
      vi.mocked(nip05.resolve).mockResolvedValue({
        pubkey: PUBKEY,
        relays: ['wss://zs1.test', 'wss://zs2.test'],
      })

      const result = await service.resolveRelaysFromNip05('_@zap.si')
      expect(result).toEqual(['wss://zs1.test', 'wss://zs2.test'])
    })

    it('returns empty array when NIP-05 fails', async () => {
      const result = await service.resolveRelaysFromNip05('_@zap.si')
      expect(result).toEqual([])
    })
  })
})
