import { useState, useCallback, useEffect, useRef } from 'react'
import { Check, Plus, X, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { ContactSheetHeader } from './ContactSheetHeader'
import { tintButton } from './contact-styles'
import { AddContactSheet, type Refusal } from './AddContactSheets'
import { ContactNameRow } from './ContactNameRow'
import { FriendZone, type FriendSection } from './FriendZone'
import { Button } from '@/ui/components/common/Button'
import type { ContactListItem as Contact } from '@/ui/hooks/use-contacts'
import type { ContactListAddressType as ContactAddressType } from '@/ui/hooks/use-contacts'
import { LIMITS } from '@/core/constants'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { useKeyboardInset } from '@/ui/hooks/use-keyboard-inset'
import { RecipientEndpointIcon } from '@/ui/components/payment/RecipientEndpointIcon'
import { addressPubkey, type AddressKind } from '@/utils/contact-relation'

function detectAddressType(address: string): ContactAddressType {
  const trimmed = address.trim()
  if (trimmed.includes('@')) return 'lightning'
  if (trimmed.startsWith('npub1') || trimmed.startsWith('nprofile1')) return 'npub'
  return 'custom'
}

interface ContactFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSave: (data: { name: string; addresses: string[]; defaultAddress: string | null }) => void
  contact?: Contact | null
  kindOf: (address: string) => AddressKind
  friend?: FriendSection
  onDelete?: () => void
  /** The person the addresses name, to tell an address of someone else (looked-up NIP-05 names included). */
  pubkeyOf?: (addresses: string[]) => string | undefined
  /** Changes to start the open form over. */
  restartKey?: number
  /** The address is someone else's: start a new contact with it instead. */
  onAddAsNewContact?: (address: string) => void
  /** Fills the address field of a new contact (an address typed, pasted or scanned before the form). */
  initialAddress?: string
}

const KIND_LABEL: Record<AddressKind, string> = { npub: 'npub', nip05: 'NIP-05', lnurl: 'LNURL', other: '' }


type VerifyErrorCode = 'invalidFormat' | 'notReachable' | 'invalidNpub' | 'noNutzapInfo' | 'noRelay' | 'decodeFailed'

type AddressVerifier = { resolve(address: string): Promise<{ capabilities: { directToken?: { mints: string[]; dmRelays?: string[] } } }> }

async function verifyAddress(
  address: string,
  type: ContactAddressType,
  addressResolver: AddressVerifier,
): Promise<{ valid: boolean; errorCode?: VerifyErrorCode }> {
  if (type === 'lightning') {
    // Simple format check: must contain @ and .
    if (!address.includes('@') || !address.includes('.')) {
      return { valid: false, errorCode: 'invalidFormat' }
    }
    try {
      await addressResolver.resolve(address)
      return { valid: true }
    } catch {
      return { valid: false, errorCode: 'notReachable' }
    }
  }

  if (type === 'npub') {
    try {
      const result = await addressResolver.resolve(address)
      const relays = result.capabilities.directToken?.dmRelays
      if (!relays || relays.length === 0) {
        return { valid: false, errorCode: 'noRelay' }
      }
      return { valid: true }
    } catch {
      return { valid: false, errorCode: address.startsWith('npub1') || address.startsWith('nprofile1') ? 'noNutzapInfo' : 'decodeFailed' }
    }
  }

  // custom type — no verification
  return { valid: true }
}

export function ContactFormModal(props: ContactFormModalProps) {
  // The state starts afresh each time the form opens. The key changes on opening only: changing it on closing would
  // tear the sheet down and cut off its exit animation.
  const [wasOpen, setWasOpen] = useState(props.isOpen)
  const [session, setSession] = useState(0)
  // A new contact started from inside the open sheet (an address that is someone else's) changes the contact while it
  // stays open. The id is followed only while open: the screen clears the contact as it closes, and that must not remount.
  const id = props.contact?.id ?? 'new'
  const [seenId, setSeenId] = useState(id)
  if (props.isOpen !== wasOpen) {
    setWasOpen(props.isOpen)
    if (props.isOpen) setSession((n) => n + 1)
  }
  if (props.isOpen && id !== seenId) setSeenId(id)
  // The state lives here, above both sheets, so it stays while the form gives way to the add sheet and back.
  return <ContactFormInner key={`${session}-${seenId}-${props.restartKey ?? 0}`} {...props} />
}

function ContactFormInner({ isOpen, contact, onSave, onClose, kindOf, friend, onDelete, pubkeyOf, onAddAsNewContact, initialAddress }: ContactFormModalProps) {
  const { t } = useTranslation()
  const { addressResolver } = useServiceRegistry()
  const [name, setName] = useState(contact?.name || '')
  const [addresses, setAddresses] = useState<string[]>(contact?.addresses.map((a) => a.value) ?? [])
  const [error, setError] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const keyboardInset = useKeyboardInset()
  // The address a send goes to without asking: set from the send sheet, shown and cleared here.
  const [defaultValue, setDefaultValue] = useState<string | null>(
    () => contact?.addresses.find((a) => a.id === contact.defaultAddressId)?.value ?? null,
  )
  const [defaultCleared, setDefaultCleared] = useState(false)

  const isEdit = !!contact

  /** Why an address cannot be added, or null when it can. */
  const checkAddress = useCallback(async (trimmed: string): Promise<string | Refusal | null> => {
    // One contact is one person: an address that names someone else goes to a contact of its own.
    // The person already in the list: known from the contact, or looked up for names not saved yet.
    let owner = pubkeyOf?.(addresses)
    for (const existing of owner ? [] : addresses) {
      owner = addressPubkey(existing) ?? (existing.includes('@')
        ? await addressResolver.resolve(existing).then((r) => r.pubkey, () => undefined)
        : undefined)
      if (owner) break
    }
    if (owner) {
      const other = addressPubkey(trimmed) ?? (trimmed.includes('@')
        ? await addressResolver.resolve(trimmed).then((r) => r.pubkey, () => undefined)
        : undefined)
      if (other && other !== owner) {
        return {
          title: t('contacts.otherPerson'),
          body: t('contacts.otherPersonBody'),
          action: { label: t('contacts.otherPersonAction'), run: () => onAddAsNewContact?.(trimmed) },
        }
      }
    }
    const addrType = detectAddressType(trimmed)
    if (addrType !== 'lightning' && addrType !== 'npub') return t('contacts.onlyLightningOrNpub')
    const result = await verifyAddress(trimmed, addrType, addressResolver)
    if (result.valid) return null
    return t(result.errorCode ? (`contacts.verify.${result.errorCode}` as const) : 'contacts.verificationFailed')
  }, [addressResolver, t, addresses, pubkeyOf, onAddAsNewContact])

  const addToList = useCallback((trimmed: string) => {
    setAddresses((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]))
  }, [])

  /** From the add sheet: a refusal goes back to that sheet, which stays open; only a good address closes it. */
  const addFromSheet = useCallback(async (raw: string): Promise<string | Refusal | void> => {
    const trimmed = raw.trim()
    if (!trimmed) return
    const refusal = await checkAddress(trimmed)
    if (refusal) return refusal
    addToList(trimmed)
    setError('')
    setShowAdd(false)
  }, [checkAddress, addToList])

  // An address given before the form (typed, pasted or scanned) joins the list like one from the add sheet;
  // there is no sheet to answer to, so a refusal is shown in the form. Deferred a tick so no state is set inside the effect itself.
  const handledInitial = useRef('')
  useEffect(() => {
    if (!initialAddress) return
    const id = setTimeout(async () => {
      // Once per address: the effect runs again whenever the list changes, and must not put back an address that was removed.
      if (handledInitial.current === initialAddress) return
      handledInitial.current = initialAddress
      const trimmed = initialAddress.trim()
      const refusal = await checkAddress(trimmed)
      if (refusal) setError(typeof refusal === 'string' ? refusal : refusal.title)
      else addToList(trimmed)
    }, 0)
    return () => clearTimeout(id)
  }, [initialAddress, checkAddress, addToList])

  const handleSave = useCallback(() => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      setError(t('contacts.nameRequired'))
      return
    }
    if (addresses.length === 0) {
      setError(t('contacts.addressRequired'))
      return
    }
    onSave({ name: trimmedName, addresses, defaultAddress: defaultValue })
    onClose()
  }, [name, addresses, defaultValue, onSave, onClose, t])

  return (
    <>
      {/* The form and the add sheet take turns with the sheets' own slide; nothing stacks. */}
      <BottomSheet
        isOpen={isOpen && !showAdd}
        onClose={onClose}
        ariaLabelledBy="contact-form-title"
        portal
        closeWhenCovered
        bottomOffset={keyboardInset}
        sheetClassName="bg-background-elevated rounded-t-sheet max-h-[85vh] overflow-hidden transition-[bottom] duration-200 ease-out motion-reduce:transition-none"
      >
      <ContactSheetHeader id="contact-form-title" title={contact ? t('contacts.editContact') : t('contacts.addContact')} onClose={onClose} />
      <div className="space-y-4 px-5 pb-6">
        {/* Name, with the friend state: a friend merges into the name line, anyone else gets a zone below it */}
        <div className="space-y-3">
          <ContactNameRow
            name={name}
            onNameChange={(value) => { setName(value.slice(0, LIMITS.MAX_CONTACT_NAME_LENGTH)); setError('') }}
            maxLength={LIMITS.MAX_CONTACT_NAME_LENGTH}
            startEditing={!contact && !name.trim()}
            friendMenu={friend && contact && friend.state === 'friend'
              ? { onUnfriend: () => friend.onAct('unfriend'), onBlock: () => friend.onAct('block') }
              : undefined}
          />
          {friend && contact && <FriendZone friend={friend} name={contact.name} />}
        </div>

        {/* Addresses */}
        <div>
          <p className="text-caption font-semibold text-foreground-muted mb-1.5">{t('contacts.address')}</p>
          {addresses.map((value) => {
            const kind = kindOf(value)
            return (
              <div key={value} className={`flex items-center gap-2.5 rounded-card px-3 h-12 mb-2 ${value === defaultValue ? 'border-[1.25px] border-brand bg-brand-50' : 'bg-background'}`}>
                <RecipientEndpointIcon kind={kind === 'lnurl' ? 'lightning' : kind === 'other' ? 'generic' : 'zappi'} className="h-4 w-4 shrink-0" />
                <span className="flex-1 min-w-0 truncate text-body text-foreground">{value}</span>
                {value === defaultValue && (
                  <button
                    type="button"
                    onClick={() => { setDefaultValue(null); setDefaultCleared(true) }}
                    aria-label={t('contacts.defaultClear')}
                    className="flex shrink-0 items-center gap-0.5 text-overline font-semibold text-brand active:opacity-60"
                  >
                    <Check className="h-3 w-3" strokeWidth={2} aria-hidden />
                    {t('contacts.defaultBadge')}
                  </button>
                )}
                <span className="shrink-0 text-overline font-semibold text-foreground-muted">{KIND_LABEL[kind]}</span>
                <button
                  onClick={() => { setAddresses((prev) => prev.filter((v) => v !== value)); if (value === defaultValue) setDefaultValue(null) }}
                  aria-label={t('common.delete')}
                  className="shrink-0 text-foreground-muted active:opacity-60"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.5} absoluteStrokeWidth />
                </button>
              </div>
            )
          })}
          <div className="flex items-center justify-end gap-2 mt-1 min-h-[28px]">
            <button
              type="button"
              onClick={() => setShowAdd(true)}
              className="flex items-center gap-1 text-body font-semibold text-brand disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} absoluteStrokeWidth />
              {t('contacts.addAddress')}
            </button>
          </div>
          {defaultCleared && !defaultValue && (
            <p role="status" className="mt-1 text-caption text-foreground-muted">{t('contacts.defaultCleared')}</p>
          )}
        </div>

        {/* Error */}
        {error && (
          <p className="text-caption text-accent-danger">{error}</p>
        )}

        {/* Actions */}
        <div className="flex gap-2 pt-1">
          {isEdit && onDelete ? (
            <Button variant="secondary" size="lg" onClick={onDelete} icon={<Trash2 className="w-4 h-4 text-foreground" strokeWidth={1.5} absoluteStrokeWidth />} className={`flex-1 ${tintButton}`}>
              {t('common.delete')}
            </Button>
          ) : (
            <Button variant="secondary" size="lg" onClick={onClose} className={`flex-1 ${tintButton}`}>
              {t('common.cancel')}
            </Button>
          )}
          <Button
            variant="brand"
            size="lg"
            onClick={handleSave}
            className="flex-1 shadow-foreground/10"
          >
            {isEdit ? t('common.save') : t('common.add')}
          </Button>
        </div>
        </div>
      </BottomSheet>
      <AddContactSheet
        isOpen={isOpen && showAdd}
        onClose={() => setShowAdd(false)}
        title={name.trim() ? t('contacts.addAddressTo', { name: name.trim() }) : t('contacts.addAddress')}
        onValue={addFromSheet}
      />
    </>
  )
}
