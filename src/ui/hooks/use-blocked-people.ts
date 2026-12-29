/** useBlockedPeople — the blocked relations as rows (settings list and count), named after address-book contacts. */

import { useMemo } from 'react'
import { useContacts } from './use-contacts'
import { useRelations } from './use-relations'
import { blockedRows } from '@/utils/contact-relation'

export function useBlockedPeople() {
  const { contacts } = useContacts()
  const rels = useRelations(contacts)
  const rows = useMemo(() => {
    const byPubkey = new Map<string, string>()
    for (const c of contacts) {
      const pubkey = rels.pubkeyOf(c)
      if (pubkey && !byPubkey.has(pubkey)) byPubkey.set(pubkey, c.name)
    }
    return blockedRows(rels.relations.values(), (pk) => byPubkey.get(pk), rels.npubOf)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- npubOf is a fresh closure each render; its crypto is stable
  }, [contacts, rels.relations, rels.pubkeyOf])
  return { rows, unblock: (pubkey: string) => rels.act(pubkey, 'unblock') }
}
