/** Pure helpers that map a contact's addresses and relation state to what the address book shows. */

import { npubDecode, nprofileDecode } from '@/core/domain/nostr-address'
import type { RelationState } from '@/core/domain/relation'

/** The Nostr pubkey an npub / nprofile names, or undefined for any other (or malformed) address. */
export function addressPubkey(value: string): string | undefined {
  const v = value.trim()
  try {
    if (v.startsWith('npub1')) return npubDecode(v)
    if (v.startsWith('nprofile1')) return nprofileDecode(v).pubkey
  } catch {
    // malformed: no pubkey
  }
  return undefined
}

/**
 * The pubkey a friend request goes to: the first address that names one.
 * `nip05Pubkeys` holds name@domain addresses already looked up (null = no Nostr identity behind it, i.e. LNURL only).
 * shortcut: one pubkey per contact; a contact holding two people's npubs is not split, split the contact first.
 */
export function contactPubkey(
  addresses: { value: string }[],
  nip05Pubkeys: Record<string, string | null | undefined>,
): string | undefined {
  for (const { value } of addresses) {
    const pubkey = addressPubkey(value) ?? nip05Pubkeys[value.trim()] ?? undefined
    if (pubkey) return pubkey
  }
  return undefined
}

export type AddressKind = 'npub' | 'nip05' | 'lnurl' | 'other'

/** npub / nprofile, a name@domain that resolved to a Nostr identity (NIP-05), or one that did not (LNURL). */
export function addressKind(value: string, nip05Pubkeys: Record<string, string | null | undefined>): AddressKind {
  const v = value.trim()
  if (v.startsWith('npub1') || v.startsWith('nprofile1')) return 'npub'
  if (v.includes('@')) return nip05Pubkeys[v] ? 'nip05' : 'lnurl'
  return 'other'
}

export type RowIndicator = Exclude<RelationState, 'none'>

export interface RelationView {
  /** What the right side of the row shows; null for none. */
  indicator: RowIndicator | null
  /** The 친구 추가 button is offered (state none). */
  showRequest: boolean
  /** ...and works: needs a pubkey to ask. */
  canRequest: boolean
  canCancel: boolean
  /** Send looks disabled; it still works as before. */
  sendDimmed: boolean
}

export function relationView(state: RelationState | undefined, hasPubkey: boolean): RelationView {
  const s = state ?? 'none'
  return {
    indicator: s === 'none' ? null : s,
    showRequest: s === 'none',
    canRequest: s === 'none' && hasPubkey,
    canCancel: s === 'outgoing',
    sendDimmed: s === 'blocked',
  }
}

/** npub1lkx3dn…q3s0g */
export function shortNpub(npub: string): string {
  return npub.length > 18 ? `${npub.slice(0, 10)}…${npub.slice(-5)}` : npub
}
