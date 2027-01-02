/**
 * ProfileService — ProfileUseCase 구현 (ZAP-144 → ZAP-160)
 *
 * 이벤트 조립은 domain/profile.ts 순수 함수.
 * 발행/조회는 NostrGateway 포트.
 * 설정 저장은 SettingsRepository 포트.
 * NIP-05 조회는 Nip05Resolver 포트.
 */

import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'
import type { Nip05Resolver } from '@/core/ports/driven/nip05-resolver.port'

/** ProfileService가 실제로 사용하는 settings 최소 인터페이스 */
interface ProfileSettings {
  getSettings(): Promise<{ mints: string[]; relays: string[] }>
  saveSettings(settings: { mints: string[]; relays: string[] }): Promise<void>
}
import type { ProfileUseCase, RecoveredProfile, ZSConfiguration } from '@/core/ports/driving/profile.usecase'
import type { NutZapInfo } from '@/core/domain/nutzap'
import { DISCOVERY_RELAYS, NOSTR_KINDS } from '@/core/constants'
import { parseNutZapInfo } from '@/core/domain/nutzap'
import {
  buildNutZapInfoDeletionEvent,
  buildRelayListEvent,
  buildDMRelayListEvent,
  parseRelayList,
} from '@/core/domain/profile'

export class ProfileService implements ProfileUseCase {
  constructor(
    private readonly nostr: Pick<NostrGateway, 'publish' | 'publishSignedTo' | 'queryEvents' | 'getRelayStatus'>,
    private readonly settings: ProfileSettings,
    private readonly nip05: Nip05Resolver,
  ) {}

  // ─── 발행 ───

  /**
   * Asks relays to delete my 10019 events. The mint list moved to the private backup, and 10019
   * let anyone read it. Throws when no relay is connected, so the caller can try again: a query
   * with no relay answers with nothing, which must not read as "there is nothing to delete".
   */
  async deleteNutZapInfo(pubkey: string): Promise<void> {
    if (!this.nostr.getRelayStatus().some((relay) => relay.connected)) throw new Error('No connected relays')
    const found = await this.nostr.queryEvents([
      { kinds: [NOSTR_KINDS.NUTZAP_INFO], authors: [pubkey], limit: 20 },
    ])
    const ids = found.filter((e) => e.pubkey === pubkey && e.kind === NOSTR_KINDS.NUTZAP_INFO).map((e) => e.id)
    await this.nostr.publish(buildNutZapInfoDeletionEvent(pubkey, ids))
  }

  async publishRelayList(pubkey: string, relays: string[]): Promise<void> {
    await this.publishList(buildRelayListEvent(pubkey, relays))
  }

  async publishDMRelayList(pubkey: string, relays: string[]): Promise<void> {
    await this.publishList(buildDMRelayListEvent(pubkey, relays))
  }

  /** To my relays, and to the discovery relays so a friend whose relays do not overlap mine can still find the list. */
  private async publishList(event: Parameters<NostrGateway['publish']>[0]): Promise<void> {
    const signed = await this.nostr.publish(event)
    // shortcut: a discovery relay that refuses is only logged, as the list reached my own relays; the next change sends it again.
    await this.nostr
      .publishSignedTo(signed, [...DISCOVERY_RELAYS])
      .catch(() => console.warn('[Profile] the discovery relays did not take the relay list'))
  }

  // The mints and p2pkPubkey are no longer published (no 10019); the parameters stay so callers need no change.
  // shortcut: drop them from the signature once the UI callers are next touched.
  async publishAll(
    pubkey: string,
    _mints: string[],
    relays: string[],
    _p2pkPubkey?: string,
    dmRelays?: string[],
  ): Promise<void> {
    await Promise.all([
      this.publishRelayList(pubkey, relays),
      this.publishDMRelayList(pubkey, dmRelays ?? relays),
    ])
  }

  // ─── 조회 ───

  async fetchNutZapInfo(pubkey: string): Promise<NutZapInfo | undefined> {
    const events = await this.nostr.queryEvents([
      { kinds: [NOSTR_KINDS.NUTZAP_INFO], authors: [pubkey], limit: 1 },
    ])
    if (events.length === 0) return undefined

    const info = parseNutZapInfo(events[0])
    if (info.mints.length === 0) return undefined
    return info
  }

  async fetchRelayList(pubkey: string): Promise<string[]> {
    const events = await this.nostr.queryEvents([
      { kinds: [NOSTR_KINDS.RELAY_LIST], authors: [pubkey], limit: 1 },
    ])
    if (events.length === 0) return []
    return parseRelayList(events[0])
  }

  // ─── 복구 ───

  async recoverProfile(pubkey: string): Promise<RecoveredProfile | null> {
    const nutzapInfo = await this.fetchNutZapInfo(pubkey)
    if (!nutzapInfo || nutzapInfo.mints.length === 0) return null

    const relayList = await this.fetchRelayList(pubkey)
    const relays = relayList.length > 0 ? relayList : (nutzapInfo.relays ?? [])

    return {
      mints: nutzapInfo.mints,
      relays,
      p2pkPubkey: nutzapInfo.p2pkPubkey,
    }
  }

  // ─── ZS 설정 ───

  async fetchZSConfiguration(zsDomain: string): Promise<ZSConfiguration | null> {
    if (!zsDomain) return null

    try {
      const nip05Result = await this.nip05.resolve(`_@${zsDomain}`)
      if (!nip05Result || nip05Result.relays.length === 0) return null

      const nutzapInfo = await this.fetchNutZapInfo(nip05Result.pubkey)
      if (!nutzapInfo || nutzapInfo.mints.length === 0) return null

      return {
        relays: nip05Result.relays,
        mints: nutzapInfo.mints,
      }
    } catch {
      return null
    }
  }

  // ─── 설정 저장 ───

  async saveProfileSettings(mints: string[], relays: string[]): Promise<void> {
    const current = await this.settings.getSettings()
    await this.settings.saveSettings({ ...current, mints, relays })
  }

  // ─── ZS relay 조회 ───

  async resolveRelaysFromNip05(address: string): Promise<string[]> {
    const result = await this.nip05.resolve(address)
    return result?.relays ?? []
  }
}
