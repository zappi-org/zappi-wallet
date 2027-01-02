/**
 * useAnswerFriendRequest — accepts or declines a friend request, for every place that shows one (the inbox row,
 * the home chip's card). Accepting someone who is not a contact yet adds them, as the address book does.
 * A second tap on the same person does nothing until the first settles.
 */

import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store'
import { actionOutcome, notDeliveredKey, shortNpub } from '@/utils/contact-relation'
import { useContacts } from './use-contacts'
import { useRelations } from './use-relations'
import { useServiceRegistry } from './use-service-registry'

export function useAnswerFriendRequest() {
  const { t } = useTranslation()
  const { relation, crypto } = useServiceRegistry()
  const addToast = useAppStore((s) => s.addToast)
  const { contacts, isReady: contactsLoaded, createContact, findByAddress } = useContacts()
  const rels = useRelations(contacts)
  const answering = useRef(new Set<string>())
  const [answeringKeys, setAnsweringKeys] = useState<string[]>([])

  const answer = useCallback(
    async (pubkey: string, action: 'accept' | 'decline'): Promise<boolean> => {
      if (answering.current.has(pubkey)) return false
      answering.current.add(pubkey)
      setAnsweringKeys([...answering.current])
      // Read before acting: once answered the request no longer counts as incoming.
      const isNew = rels.orphanIncoming.some((r) => r.pubkey === pubkey)
      try {
        let outcome: ReturnType<typeof actionOutcome>
        let notDelivered: ReturnType<typeof notDeliveredKey> = 'contacts.relation.notDelivered'
        try {
          const result = await relation.act(pubkey, action)
          outcome = actionOutcome(result)
          notDelivered = notDeliveredKey(result)
        } catch {
          outcome = 'failed'
        }
        if (outcome === 'failed') {
          addToast({ type: 'error', message: t('contacts.relation.failed'), duration: 3000 })
          return false
        }
        // The change is kept; the person is told it did not reach the other side.
        if (outcome === 'kept') addToast({ type: 'error', message: t(notDelivered), duration: 4000 })
        if (action !== 'accept' || !isNew) return true
        const npub = crypto.encodeNpub(pubkey)
        const name = shortNpub(npub)
        try {
          // A second run (another screen, a retry) must not add the same person twice.
          if (!(await findByAddress(npub))) await createContact({ name, addresses: [npub] })
          addToast({ type: 'success', message: t('contacts.relation.addedContact', { name }), duration: 3000 })
        } catch {
          addToast({ type: 'error', message: t('inbox.acceptedNotSaved'), duration: 4000 })
        }
        return true
      } finally {
        answering.current.delete(pubkey)
        setAnsweringKeys([...answering.current])
      }
    },
    [rels, relation, crypto, addToast, t, createContact, findByAddress],
  )

  // Until the address book and the relations have loaded "is this person a contact?" has no answer yet.
  const locked = useCallback(
    (pubkey: string) => !contactsLoaded || !rels.relationOf(pubkey) || answeringKeys.includes(pubkey),
    [contactsLoaded, rels, answeringKeys],
  )

  return { answer, locked }
}
