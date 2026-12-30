/**
 * profile — 프로필 이벤트 조립/파싱 순수 함수
 *
 * I/O 없음, 외부 의존 없음.
 * 이벤트 발행/조회는 서비스에서 NostrGateway 포트로 위임.
 */

import type { UnsignedNostrEvent, NostrEvent } from './nostr'
// Domain-level constants (inlined for R1 purity — domain imports nothing)
const NOSTR_KINDS = { NUTZAP_INFO: 10019, RELAY_LIST: 10002, DM_RELAY_LIST: 10050, DELETION: 5 } as const

// ─── Build (이벤트 조립) ───

/**
 * NIP-09 request to delete my 10019 events. The `a` tag names the replaceable event itself, which
 * covers every version up to now; the `e` tags name the copies that were found, for relays that
 * only look at ids.
 */
export function buildNutZapInfoDeletionEvent(pubkey: string, eventIds: string[]): UnsignedNostrEvent {
  return {
    pubkey,
    created_at: Math.floor(Date.now() / 1000),
    kind: NOSTR_KINDS.DELETION,
    tags: [
      ['a', `${NOSTR_KINDS.NUTZAP_INFO}:${pubkey}:`],
      ...eventIds.map((id) => ['e', id]),
      ['k', String(NOSTR_KINDS.NUTZAP_INFO)],
    ],
    content: '',
  }
}

export function buildRelayListEvent(
  pubkey: string,
  relays: string[],
): UnsignedNostrEvent {
  const tags = relays.map((relay) => ['r', relay])

  return {
    pubkey,
    created_at: Math.floor(Date.now() / 1000),
    kind: NOSTR_KINDS.RELAY_LIST,
    tags,
    content: '',
  }
}

export function buildDMRelayListEvent(
  pubkey: string,
  relays: string[],
): UnsignedNostrEvent {
  const tags = relays.map((relay) => ['relay', relay])

  return {
    pubkey,
    created_at: Math.floor(Date.now() / 1000),
    kind: NOSTR_KINDS.DM_RELAY_LIST,
    tags,
    content: '',
  }
}

// ─── Parse (이벤트 파싱) ───

export function parseRelayList(event: NostrEvent): string[] {
  return event.tags
    .filter((tag) => tag[0] === 'r' && tag[1])
    .map((tag) => tag[1])
}

export function parseDMRelayList(event: NostrEvent): string[] {
  return event.tags
    .filter((tag) => tag[0] === 'relay' && tag[1])
    .map((tag) => tag[1])
}
