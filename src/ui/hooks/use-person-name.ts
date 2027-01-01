import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { shortNpub } from '@/utils/contact-relation'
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
      return contacts.find((c) => c.addresses?.some((a) => a.value === npub))?.name
    },
    [crypto, contacts],
  )
  const whoIs = useCallback(
    (pubkey: string) => known(pubkey) ?? `${t('contacts.unnamed')} · ${shortNpub(crypto.encodeNpub(pubkey))}`,
    [known, crypto, t],
  )
  return { known, whoIs }
}
