import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { contactPubkey, shortNpub } from '@/utils/contact-relation'
import { useContacts } from './use-contacts'
import { useServiceRegistry } from './use-service-registry'

/**
 * A person by their Nostr key. `known` is the address book's name (or undefined);
 * `whoIs` falls back to "no name" with the short key.
 */
export function usePersonName() {
  const { t } = useTranslation()
  const { crypto } = useServiceRegistry()
  const { contacts } = useContacts()
  const known = useCallback(
    (pubkey: string) => {
      const npub = crypto.encodeNpub(pubkey)
      // The npub as typed, or an nprofile / npub that decodes to the same key.
      return contacts.find((c) => c.addresses?.some((a) => a.value === npub) || contactPubkey(c.addresses ?? [], {}) === pubkey)?.name
    },
    [crypto, contacts],
  )
  /** The address book's name for them; a contact saved from a bare key is named after that key, which says nothing, so it is no name. */
  const named = useCallback(
    (pubkey?: string) => {
      const saved = pubkey ? known(pubkey) : undefined
      return saved && !saved.startsWith('npub1') ? saved : undefined
    },
    [known],
  )
  const whoIs = useCallback(
    (pubkey: string) => known(pubkey) ?? `${t('contacts.unnamed')} · ${shortNpub(crypto.encodeNpub(pubkey))}`,
    [known, crypto, t],
  )
  return { known, named, whoIs }
}
