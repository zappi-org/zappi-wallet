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
  const id = npub.startsWith('npub1') ? npub.slice(5) : npub
  return id.length > 10 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id
}

export interface BlockedRow {
  pubkey: string
  /** Contact name, or the short npub when no contact holds this pubkey. */
  name: string
  npub: string
  isContact: boolean
  /** ms the person was blocked (a blocked relation's closedAt). */
  blockedAt: number
}

/** Blocked relations, newest block first, named after the contact that holds the pubkey if there is one. */
export function blockedRows(
  relations: Iterable<{ pubkey: string; state: RelationState; closedAt: number }>,
  contactNameOf: (pubkey: string) => string | undefined,
  npubOf: (pubkey: string) => string,
): BlockedRow[] {
  return [...relations]
    .filter((r) => r.state === 'blocked')
    .map((r) => {
      const npub = npubOf(r.pubkey)
      const contact = contactNameOf(r.pubkey)
      return { pubkey: r.pubkey, name: contact ?? shortNpub(npub), npub, isContact: contact !== undefined, blockedAt: r.closedAt }
    })
    .sort((a, b) => b.blockedAt - a.blockedAt)
}

/** What an action did to the person: `sent` went out, `kept` changed the relation but the message did not reach them, `failed` changed nothing. */
export type ActionOutcome = 'sent' | 'kept' | 'failed'

/** The toast for an action that changed the relation but did not reach the person. */
export function notDeliveredKey(
  result: { ok: boolean; value?: { failure?: 'no-relays' } },
): 'contacts.relation.notFound' | 'contacts.relation.notDelivered' {
  return result.ok && result.value?.failure === 'no-relays'
    ? 'contacts.relation.notFound'
    : 'contacts.relation.notDelivered'
}

export function actionOutcome(result: { ok: false } | { ok: true; value: { delivered: boolean } }): ActionOutcome {
  if (!result.ok) return 'failed'
  return result.value.delivered ? 'sent' : 'kept'
}
