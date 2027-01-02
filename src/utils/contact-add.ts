/** Pure helpers for the add-a-contact paths: what a scanned or pasted string is, and when to offer a friend request. */

import type { RelationState } from '@/core/domain/relation'
import { nprofileDecode } from '@/core/domain/nostr-address'
import { addressPubkey } from './contact-relation'

export type ScanOutcome =
  /** `hints`: the relays an nprofile named, for the first friend request only; never saved. */
  | { kind: 'new'; pubkey: string; value: string; hints: string[] }
  | { kind: 'existing'; pubkey: string; contactId: string }
  | { kind: 'address'; value: string }

/** An npub / nprofile is a person (new or already saved); anything else is just an address for the form. */
export function classifyScan(
  raw: string,
  contacts: { id: string; pubkey?: string }[],
): ScanOutcome {
  const value = raw.trim().replace(/^nostr:/i, '')
  const pubkey = addressPubkey(value)
  if (!pubkey) return { kind: 'address', value }
  const existing = contacts.find((c) => c.pubkey === pubkey)
  return existing ? { kind: 'existing', pubkey, contactId: existing.id } : { kind: 'new', pubkey, value, hints: value.startsWith('nprofile1') ? (nprofileDecode(value).relays ?? []) : [] }
}

/** W4: offer a friend request only for a zappi contact nobody has acted on yet. */
export function offersFriendRequest(pubkey: string | undefined, state: RelationState | undefined): boolean {
  return !!pubkey && (state ?? 'none') === 'none'
}
