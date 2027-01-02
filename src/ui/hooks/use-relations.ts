/**
 * useRelations — RelationUseCase driving adapter (hook) for the address book.
 *
 * Reads every relation once and again whenever the core says one changed, and ends
 * unanswered requests when the screen opens. A contact has no pubkey of its own: it comes from
 * its npub / nprofile, or from looking up a name@domain address (cached while the screen lives).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Relation, RelationAction, RelationState } from '@/core/domain/relation'
import type { ContactListItem } from './use-contacts'
import { useServiceRegistry } from './use-service-registry'
import { addressKind, addressPubkey, contactPubkey } from '@/utils/contact-relation'

export function useRelations(contacts: ContactListItem[]) {
  const { relation, addressResolver, eventBus, crypto } = useServiceRegistry()
  const [relations, setRelations] = useState<Map<string, Relation>>(new Map())
  // null: looked up, no Nostr identity behind it (LNURL only)
  const [nip05, setNip05] = useState<Record<string, string | null>>({})
  const asked = useRef(new Set<string>())

  const refresh = useCallback(async () => {
    setRelations(new Map((await relation.list()).map((r) => [r.pubkey, r])))
  }, [relation])

  useEffect(() => {
    const load = () => void refresh().catch(() => {})
    void relation.expireStaleRequests().catch(() => 0).then(load)
    // relations:changed is announced after every change, friend-ended included.
    return eventBus.on('relations:changed', load)
  }, [relation, eventBus, refresh])

  // name@domain addresses are told apart (NIP-05 or LNURL) by looking them up once.
  useEffect(() => {
    for (const { value } of contacts.flatMap((c) => c.addresses)) {
      const v = value.trim()
      if (!v.includes('@') || addressPubkey(v) || asked.current.has(v)) continue
      asked.current.add(v)
      addressResolver
        .resolve(v)
        .then((r) => r.pubkey ?? null, () => null)
        .then((pubkey) => setNip05((prev) => ({ ...prev, [v]: pubkey })))
    }
  }, [contacts, addressResolver])

  const pubkeyOf = useCallback(
    (contact: Pick<ContactListItem, 'addresses'>) => contactPubkey(contact.addresses, nip05),
    [nip05],
  )
  const stateOf = useCallback(
    (contact: Pick<ContactListItem, 'addresses'>): RelationState => {
      const pubkey = pubkeyOf(contact)
      return (pubkey && relations.get(pubkey)?.state) || 'none'
    },
    [pubkeyOf, relations],
  )
  const kindOf = useCallback((value: string) => addressKind(value, nip05), [nip05])

  /** Requests waiting for an answer whose sender is not in the address book. */
  const orphanIncoming = useMemo(() => {
    const known = new Set(contacts.map((c) => contactPubkey(c.addresses, nip05)))
    return [...relations.values()]
      .filter((r) => r.state === 'incoming' && !known.has(r.pubkey))
      .sort((a, b) => (a.receivedAt ?? 0) - (b.receivedAt ?? 0))
  }, [contacts, relations, nip05])

  const act = useCallback(
    async (pubkey: string, action: Exclude<RelationAction, 'expire'>, hints?: string[]) => {
      const result = await relation.act(pubkey, action, hints)
      await refresh()
      return result
    },
    [relation, refresh],
  )

  return {
    relations,
    pubkeyOf,
    stateOf,
    relationOf: (pubkey: string) => relations.get(pubkey),
    kindOf,
    orphanIncoming,
    npubOf: (pubkey: string) => crypto.encodeNpub(pubkey),
    act,
    listIncoming: () => relation.listIncoming(),
  }
}
