import { useState, useCallback } from 'react'
import { Loader2, CheckCircle2, AlertCircle, Plus, X, UserMinus, Ban, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Modal } from '@/ui/components/common'
import { Button } from '@/ui/components/common/Button'
import { QrScannerModal } from '@/ui/components/common/QrScannerModal'
import { CameraFilled } from '@/ui/components/icons/CameraFilled'
import type { ContactListItem as Contact } from '@/ui/hooks/use-contacts'
import type { ContactListAddressType as ContactAddressType } from '@/ui/hooks/use-contacts'
import { LIMITS } from '@/core/constants'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { RecipientEndpointIcon } from '@/ui/components/payment/RecipientEndpointIcon'
import type { RelationState } from '@/core/domain/relation'
import type { AddressKind } from '@/utils/contact-relation'

function detectAddressType(address: string): ContactAddressType {
  const trimmed = address.trim()
  if (trimmed.includes('@')) return 'lightning'
  if (trimmed.startsWith('npub1') || trimmed.startsWith('nprofile1')) return 'npub'
  return 'custom'
}

/** What the friend section of the edit screen needs; the actions happen at once, not on save. */
export interface FriendSection {
  state: RelationState
  canRequest: boolean
  onRequest: () => void
  onAct: (action: 'cancel' | 'unfriend' | 'block' | 'unblock') => void
}

interface ContactFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSave: (data: { name: string; addresses: string[] }) => void
  contact?: Contact | null
  kindOf: (address: string) => AddressKind
  friend?: FriendSection
  onDelete?: () => void
  /** Fills the address field of a new contact (an address typed, pasted or scanned before the form). */
  initialAddress?: string
}

const KIND_LABEL: Record<AddressKind, string> = { npub: 'npub', nip05: 'NIP-05', lnurl: 'LNURL', other: '' }

type VerifyStatus = 'idle' | 'verifying' | 'valid' | 'invalid'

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

export function ContactFormModal({ isOpen, onClose, onSave, contact, kindOf, friend, onDelete, initialAddress }: ContactFormModalProps) {
  const { t } = useTranslation()
  const resetKey = `${isOpen}-${contact?.id ?? 'new'}`

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={contact ? t('contacts.editContact') : t('contacts.addContact')}
    >
      <ContactFormInner key={resetKey} contact={contact} onSave={onSave} onClose={onClose} kindOf={kindOf} friend={friend} onDelete={onDelete} initialAddress={initialAddress} />
    </Modal>
  )
}

function ContactFormInner({ contact, onSave, onClose, kindOf, friend, onDelete, initialAddress }: Pick<ContactFormModalProps, 'contact' | 'onSave' | 'onClose' | 'kindOf' | 'friend' | 'onDelete' | 'initialAddress'>) {
  const { t } = useTranslation()
  const { addressResolver } = useServiceRegistry()
  const [name, setName] = useState(contact?.name || '')
  const [addresses, setAddresses] = useState<string[]>(contact?.addresses.map((a) => a.value) ?? [])
  // What is typed in the add field; it joins the list on + or on save.
  const [address, setAddress] = useState(initialAddress ?? '')
  const [error, setError] = useState('')
  const [verifyStatus, setVerifyStatus] = useState<VerifyStatus>('idle')
  const [showScanner, setShowScanner] = useState(false)

  const isEdit = !!contact

  /** The list with the typed address verified and added; null (with the error shown) when it is not good. */
  const withPending = useCallback(async (): Promise<string[] | null> => {
    const trimmed = address.trim()
    if (!trimmed) return addresses
    const addrType = detectAddressType(trimmed)
    if (addrType !== 'lightning' && addrType !== 'npub') {
      setError(t('contacts.onlyLightningOrNpub'))
      return null
    }
    setVerifyStatus('verifying')
    setError('')
    const result = await verifyAddress(trimmed, addrType, addressResolver)
    if (!result.valid) {
      setVerifyStatus('invalid')
      const errorKey = result.errorCode ? (`contacts.verify.${result.errorCode}` as const) : 'contacts.verificationFailed'
      setError(t(errorKey))
      return null
    }
    setVerifyStatus('valid')
    return addresses.includes(trimmed) ? addresses : [...addresses, trimmed]
  }, [address, addresses, addressResolver, t])

  const handleAddAddress = useCallback(async () => {
    const next = await withPending()
    if (!next) return
    setAddresses(next)
    setAddress('')
    setVerifyStatus('idle')
  }, [withPending])

  const handleSave = useCallback(async () => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      setError(t('contacts.nameRequired'))
      return
    }
    const next = await withPending()
    if (!next) return
    if (next.length === 0) {
      setError(t('contacts.addressRequired'))
      return
    }
    onSave({ name: trimmedName, addresses: next })
    onClose()
  }, [name, withPending, onSave, onClose, t])

  const handleScan = useCallback((result: string) => {
    setShowScanner(false)
    const trimmed = result.trim()
    if (trimmed) {
      setAddress(trimmed)
      setError('')
      setVerifyStatus('idle')
    }
  }, [])

  return (
    <div className="space-y-5 py-2">
      {/* Name */}
      <div>
        <p className="text-caption font-medium text-foreground-muted mb-1">
          {t('contacts.name')} <span className="text-overline text-foreground-muted ml-1">{name.length}/{LIMITS.MAX_CONTACT_NAME_LENGTH}</span>
        </p>
        <div className="flex items-center border-b border-border focus-within:border-foreground/20 transition-colors">
          <input
            type="text"
            value={name}
            onChange={(e) => { setName(e.target.value.slice(0, LIMITS.MAX_CONTACT_NAME_LENGTH)); setError('') }}
            placeholder={t('contacts.namePlaceholder')}
            maxLength={LIMITS.MAX_CONTACT_NAME_LENGTH}
            className="flex-1 min-w-0 bg-transparent py-2 text-body font-medium text-foreground placeholder:text-foreground-muted placeholder:font-medium focus:outline-none"
          />
        </div>
      </div>

      {/* Addresses */}
      <div>
        <p className="text-caption font-medium text-foreground-muted mb-1">{t('contacts.address')}</p>
        {addresses.map((value) => {
          const kind = kindOf(value)
          return (
            <div key={value} className="flex items-center gap-2 rounded-card bg-foreground/[0.04] px-3 py-2.5 mb-2">
              <RecipientEndpointIcon kind={kind === 'lnurl' ? 'lightning' : kind === 'other' ? 'generic' : 'zappi'} className="h-4 w-4 shrink-0" />
              <span className="flex-1 min-w-0 truncate text-caption text-foreground">{value}</span>
              <span className="shrink-0 text-overline text-foreground-muted">{KIND_LABEL[kind]}</span>
              <button
                onClick={() => setAddresses((prev) => prev.filter((v) => v !== value))}
                aria-label={t('common.delete')}
                className="shrink-0 text-foreground-muted active:opacity-60"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} absoluteStrokeWidth />
              </button>
            </div>
          )
        })}
        <div className="flex items-center border-b border-border focus-within:border-foreground/20 transition-colors">
          <input
            type="text"
            value={address}
            onChange={(e) => { setAddress(e.target.value); setError(''); setVerifyStatus('idle') }}
            placeholder={t('contacts.addressPlaceholder')}
            className="flex-1 min-w-0 bg-transparent py-2 text-body font-medium text-foreground placeholder:text-foreground-muted placeholder:font-medium focus:outline-none"
          />
          <button
            onClick={() => setShowScanner(true)}
            aria-label={t('scanner.title')}
            className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-foreground/[0.04] active:bg-foreground/[0.06] transition-colors shrink-0"
          >
            <CameraFilled className="text-foreground-muted" />
          </button>
        </div>
        <div className="flex items-center gap-2 mt-1.5 min-h-[20px]">
          <button
            onClick={handleAddAddress}
            disabled={!address.trim() || verifyStatus === 'verifying'}
            className="flex items-center gap-1 text-caption font-medium text-brand disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} absoluteStrokeWidth />
            {t('contacts.addAddress')}
          </button>
          {verifyStatus === 'verifying' && (
            <Loader2 className="w-3.5 h-3.5 text-foreground-muted animate-spin" />
          )}
          {verifyStatus === 'valid' && (
            <CheckCircle2 className="w-3.5 h-3.5 text-accent-primary" />
          )}
          {verifyStatus === 'invalid' && (
            <AlertCircle className="w-3.5 h-3.5 text-accent-danger" />
          )}
        </div>
      </div>

      {friend && contact && <FriendSectionView friend={friend} />}

      {/* Error */}
      {error && (
        <p className="text-caption text-accent-danger">{error}</p>
      )}

      {/* Actions */}
      <div className="flex gap-2 pt-1">
        {isEdit && onDelete ? (
          <Button variant="secondary" size="lg" onClick={onDelete} icon={<Trash2 className="w-4 h-4 text-accent-danger" />} className="flex-1">
            {t('common.delete')}
          </Button>
        ) : (
          <Button variant="secondary" size="lg" onClick={onClose} className="flex-1">
            {t('common.cancel')}
          </Button>
        )}
        <Button
          variant="brand"
          size="lg"
          onClick={handleSave}
          loading={verifyStatus === 'verifying'}
          className="flex-1 shadow-foreground/10"
        >
          {isEdit ? t('common.save') : t('common.add')}
        </Button>
      </div>

      <QrScannerModal isOpen={showScanner} onClose={() => setShowScanner(false)} onScan={handleScan} />
    </div>
  )
}

function FriendSectionView({ friend }: { friend: FriendSection }) {
  const { t } = useTranslation()
  const { state } = friend
  const status: Record<RelationState, string> = {
    none: t('contacts.relation.notFriend'),
    outgoing: t('contacts.relation.pending'),
    incoming: t('contacts.relation.incomingHint'),
    friend: t('contacts.relation.mutual'),
    blocked: t('contacts.relation.blockedHint'),
  }
  return (
    <div className="rounded-card bg-foreground/[0.04] p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-body font-semibold text-foreground">{t('contacts.relation.friend')}</p>
          <p className="text-caption text-foreground-muted">{status[state]}</p>
        </div>
        {state === 'none' && (
          <Button variant="brand" size="sm" disabled={!friend.canRequest} onClick={friend.onRequest}>
            {t('contacts.relation.add')}
          </Button>
        )}
        {state === 'outgoing' && (
          <Button variant="secondary" size="sm" onClick={() => friend.onAct('cancel')}>
            {t('contacts.relation.cancelRequest')}
          </Button>
        )}
        {state === 'blocked' && (
          <Button variant="secondary" size="sm" onClick={() => friend.onAct('unblock')}>
            {t('contacts.relation.unblock')}
          </Button>
        )}
      </div>
      {state === 'none' && !friend.canRequest && (
        <p className="mt-2 text-overline text-foreground-muted">{t('contacts.relation.needsZappi')}</p>
      )}
      {state === 'friend' && (
        <div className="flex gap-2 mt-3">
          <Button variant="secondary" size="md" icon={<UserMinus className="w-3.5 h-3.5" />} onClick={() => friend.onAct('unfriend')} className="flex-1">
            {t('contacts.relation.unfriend')}
          </Button>
          <Button variant="secondary" size="md" icon={<Ban className="w-3.5 h-3.5" strokeWidth={1.5} absoluteStrokeWidth />} onClick={() => friend.onAct('block')} className="flex-1">
            {t('contacts.relation.block')}
          </Button>
        </div>
      )}
    </div>
  )
}
