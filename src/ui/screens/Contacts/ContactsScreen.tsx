import { useState, useCallback, useMemo } from 'react'
import { Plus, Search, Pencil, ArrowUpRight, Loader2, UserPlus, UserCheck, Ban, X } from 'lucide-react'
import { IdentificationIcon } from '@heroicons/react/24/outline'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion } from 'motion/react'
import { EmptyState } from '@/ui/components/common/EmptyState'
import { ConfirmDialog } from '@/ui/components/common/ConfirmDialog'
import { MintSelectBottomSheet } from '@/ui/components/payment/MintSelectBottomSheet'
import { ContactFormModal } from './ContactFormModal'
import { useInputParser } from '@/ui/hooks/use-input-parser'
import type { ValidatedData } from '@/core/domain/input-types'
import { resolveSendRoute, resolveDirectPaymentOrLookupFailure, SEND_ROUTE_ERROR_I18N } from '@/core/domain/send-route-resolution'
import { useAppStore } from '@/store'
import { isSameMintUrl } from '@/utils/url'
import { useContacts } from '@/ui/hooks/use-contacts'
import type { ContactListItem as Contact } from '@/ui/hooks/use-contacts'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { ContactAddressIcon } from '@/ui/components/payment/RecipientEndpointIcon'
import { useRelations } from '@/ui/hooks/use-relations'
import { RecentActionBar } from './RecentActionBar'
import { useRecentAction } from '@/ui/hooks/use-recent-action'
import { FriendRequestSheet, IncomingRequestSheet, UnblockSheet, type RelationSheetTarget } from './RelationSheets'
import { blockedSendNeedsUnblock, contactPubkey, relationView, shortNpub } from '@/utils/contact-relation'
import { classifyScan, offersFriendRequest } from '@/utils/contact-add'
import { AddContactSheet, MyQrSheet, SavedOfferSheet, ScanConfirmSheet } from './AddContactSheets'
import { RELATION } from '@/core/constants'

export interface ContactsScreenProps {
  /** Called with validated data + contact name + selected mint when send is confirmed */
  onSendToContact?: (validatedData: ValidatedData, displayName: string, mintUrl: string) => void
}

export function ContactsScreen({ onSendToContact }: ContactsScreenProps) {
  const { t } = useTranslation()
  const addToast = useAppStore((s) => s.addToast)
  const settings = useAppStore((s) => s.settings)
  const inputParser = useInputParser()
  const { nostrDirectPayment, addressResolver, crypto } = useServiceRegistry()
  const nostrPubkey = useAppStore((s) => s.nostrPubkey)
  const { contacts, createContact, updateContact, deleteContact: deleteContactById } = useContacts()
  const [searchQuery, setSearchQuery] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [showMyQr, setShowMyQr] = useState(false)
  const [formAddress, setFormAddress] = useState('')
  const [scanTarget, setScanTarget] = useState<{ pubkey: string; npub: string } | null>(null)
  const [savedOffer, setSavedOffer] = useState<{ pubkey: string; name: string } | null>(null)
  const [recent, showRecent] = useRecentAction()
  const [editingContact, setEditingContact] = useState<Contact | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Contact | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [sendingId, setSendingId] = useState<string | null>(null)
  const rels = useRelations(contacts)
  const [friendTarget, setFriendTarget] = useState<RelationSheetTarget | null>(null)
  const [incomingTarget, setIncomingTarget] = useState<(RelationSheetTarget & { until: number; isContact: boolean }) | null>(null)
  const [blockedSend, setBlockedSend] = useState<(RelationSheetTarget & { contact: Contact }) | null>(null)
  const [relationBusy, setRelationBusy] = useState(false)
  const [pendingSend, setPendingSend] = useState<{ data: ValidatedData; name: string; commonMintUrls?: string[] } | null>(null)

  // A request from someone not in the address book gets a row of its own, named by short npub.
  const orphanRows = useMemo<Contact[]>(() => rels.orphanIncoming.map((r) => {
    const npub = rels.npubOf(r.pubkey)
    return {
      id: `incoming-${r.pubkey}`, name: shortNpub(npub), address: npub, addressType: 'npub',
      addresses: [{ id: r.pubkey, value: npub, type: 'npub' }], createdAt: 0, updatedAt: 0,
    }
  }), [rels])

  const filtered = useMemo(() => {
    if (!searchQuery.trim()) return [...orphanRows, ...contacts]
    const q = searchQuery.toLowerCase()
    return contacts.filter(
      (c) => c.name.toLowerCase().includes(q) || c.address.toLowerCase().includes(q)
    )
  }, [contacts, orphanRows, searchQuery])

  const handleSave = useCallback(async (data: { name: string; addresses: string[] }) => {
    if (editingContact) {
      await updateContact(editingContact.id, data)
    } else {
      await createContact(data)
      // W4: a new zappi contact nobody has acted on gets one offer of a friend request.
      let pubkey = contactPubkey(data.addresses.map((value) => ({ value })), {})
      if (!pubkey) {
        const lookup = data.addresses.find((v) => v.includes('@'))
        pubkey = lookup ? await addressResolver.resolve(lookup).then((r) => r.pubkey, () => undefined) : undefined
      }
      if (pubkey && offersFriendRequest(pubkey, rels.relationOf(pubkey)?.state)) setSavedOffer({ pubkey, name: data.name })
    }
    setFormAddress('')
  }, [editingContact, createContact, updateContact, addressResolver, rels])

  const relationFailed = useCallback(
    () => addToast({ type: 'error', message: t('contacts.relation.failed'), duration: 3000 }),
    [addToast, t],
  )

  /** Runs one relation action; the row and the edit screen follow the refreshed state. */
  const runAction = useCallback(async (pubkey: string, action: Parameters<typeof rels.act>[1]) => {
    try {
      const result = await rels.act(pubkey, action)
      if (!result.ok) relationFailed()
      return result.ok
    } catch {
      relationFailed()
      return false
    }
  }, [rels, relationFailed])

  const askFriend = useCallback((contact: Contact) => {
    const pubkey = rels.pubkeyOf(contact)
    if (!pubkey) return
    // The edit screen sits above the sheet, so it closes first.
    setShowForm(false)
    setFriendTarget({ pubkey, name: contact.name, npub: rels.npubOf(pubkey) })
  }, [rels])

  const confirmFriend = useCallback(async () => {
    if (!friendTarget) return
    setRelationBusy(true)
    try {
      if (await runAction(friendTarget.pubkey, 'request')) {
        showRecent(t('contacts.relation.sent', { name: friendTarget.name }))
      }
    } finally {
      setRelationBusy(false)
      setFriendTarget(null)
    }
  }, [friendTarget, runAction, showRecent, t])

  const openIncoming = useCallback((contact: Contact) => {
    const pubkey = rels.pubkeyOf(contact)
    if (!pubkey) return
    const r = rels.relationOf(pubkey)
    setIncomingTarget({
      pubkey, name: contact.name, npub: rels.npubOf(pubkey),
      until: (r?.requestedAt ?? r?.receivedAt ?? Date.now()) + RELATION.REQUEST_TTL_MS,
      isContact: !contact.id.startsWith('incoming-'),
    })
  }, [rels])

  const answerIncoming = useCallback(async (accept: boolean) => {
    if (!incomingTarget) return
    const { pubkey, name, npub, isContact } = incomingTarget
    setRelationBusy(true)
    try {
      if (!(await runAction(pubkey, accept ? 'accept' : 'decline'))) return
      if (accept && !isContact) {
        await createContact({ name, addresses: [npub] })
        showRecent(t('contacts.relation.addedContact', { name }))
      }
    } finally {
      setRelationBusy(false)
      setIncomingTarget(null)
    }
  }, [incomingTarget, runAction, createContact, showRecent, t])

  const deleteIsFriend = !!deleteTarget && rels.stateOf(deleteTarget) === 'friend'

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    // Deleting only removes the local record; a friend stays a friend unless the relation ends too.
    if (deleteIsFriend) {
      const pubkey = rels.pubkeyOf(deleteTarget)
      if (pubkey && !(await runAction(pubkey, 'unfriend'))) return
    }
    await deleteContactById(deleteTarget.id)
    setDeleteTarget(null)
    setExpandedId(null)
  }, [deleteTarget, deleteIsFriend, rels, runAction, deleteContactById])

  const handleEdit = useCallback((contact: Contact) => {
    setEditingContact(contact)
    setShowForm(true)
    setExpandedId(null)
  }, [])

  const handleDeleteFromForm = useCallback(() => {
    setDeleteTarget(editingContact)
    setShowForm(false)
  }, [editingContact])

  const handleAdd = useCallback(() => {
    setEditingContact(null)
    setFormAddress('')
    setShowAdd(true)
  }, [])

  /** W1 gave us a typed, pasted or scanned value. */
  const handleAddValue = useCallback((raw: string) => {
    setShowAdd(false)
    const outcome = classifyScan(raw, contacts.map((c) => ({ id: c.id, pubkey: rels.pubkeyOf(c) })))
    if (outcome.kind === 'new') {
      setScanTarget({ pubkey: outcome.pubkey, npub: rels.npubOf(outcome.pubkey) })
    } else if (outcome.kind === 'existing') {
      const existing = contacts.find((c) => c.id === outcome.contactId)
      addToast({ type: 'info', message: t('contacts.add.alreadyContact', { name: existing?.name }), duration: 3000 })
      if (existing) handleEdit(existing)
    } else {
      setFormAddress(outcome.value)
      setShowForm(true)
    }
  }, [contacts, rels, addToast, t, handleEdit])

  const saveScanned = useCallback(async (name: string, request: boolean) => {
    if (!scanTarget) return
    setRelationBusy(true)
    try {
      const savedName = name.trim() || shortNpub(scanTarget.npub)
      const saved = await createContact({ name: savedName, addresses: [scanTarget.npub] })
      if (!saved) { relationFailed(); return }
      if (request && await runAction(scanTarget.pubkey, 'request')) {
        showRecent(t('contacts.relation.sent', { name: savedName }))
      }
    } finally {
      setRelationBusy(false)
      setScanTarget(null)
    }
  }, [scanTarget, createContact, runAction, relationFailed, showRecent, t])

  const sendSavedOffer = useCallback(async () => {
    if (!savedOffer) return
    setRelationBusy(true)
    try {
      if (await runAction(savedOffer.pubkey, 'request')) {
        showRecent(t('contacts.relation.sent', { name: savedOffer.name }))
      }
    } finally {
      setRelationBusy(false)
      setSavedOffer(null)
    }
  }, [savedOffer, runAction, showRecent, t])

  const myNpub = useMemo(() => (nostrPubkey ? crypto.encodeNpub(nostrPubkey) : ''), [nostrPubkey, crypto])
  // The same relay hints a friend payment request carries (settings.relays).
  const myNprofile = useMemo(
    () => (nostrPubkey ? crypto.encodeNprofile(nostrPubkey, settings.relays ?? []) : ''),
    [nostrPubkey, crypto, settings.relays],
  )

  const handleToggle = useCallback((id: string) => {
    setExpandedId((prev) => prev === id ? null : id)
  }, [])

  const handleSend = useCallback(async (contact: Contact, skipBlockedCheck = false) => {
    if (!onSendToContact) return
    const pubkey = rels.pubkeyOf(contact)
    // T3: a blocked person cannot be paid by zappi address. A contact that also has LNURL is the later address-choice sheet.
    if (!skipBlockedCheck && pubkey && rels.stateOf(contact) === 'blocked'
      && blockedSendNeedsUnblock(contact.addresses.map((a) => rels.kindOf(a.value)))) {
      setBlockedSend({ pubkey, name: contact.name, npub: rels.npubOf(pubkey), contact })
      return
    }
    setSendingId(contact.id)
    try {
      if (contact.addressType === 'npub') {
        // No catch guards this branch, so a rejected lookup (relay down,
        // malformed npub) would only clear the spinner and leave the tap
        // silent — route it through the same domain error instead.
        const resolution = await resolveDirectPaymentOrLookupFailure(() =>
          nostrDirectPayment.resolve({
            address: contact.address,
            ownMintUrls: settings.mints,
            selectedMintUrl: null,
          })
        )

        const decision = resolveSendRoute(resolution)

        switch (decision.kind) {
          case 'advance':
          case 'needs-mint-selection':
            setPendingSend({
              data: decision.data,
              name: contact.name,
              commonMintUrls: decision.commonMintUrls,
            })
            return
          case 'error':
            addToast({ type: 'error', message: t(SEND_ROUTE_ERROR_I18N[decision.error]), duration: 3000 })
            return
        }
      }

      const detected = inputParser.detectAndClassify(contact.address)
      if (detected.type === 'unknown') {
        addToast({ type: 'error', message: t('send.destination.unrecognized'), duration: 3000 })
        return
      }
      try {
        const validated = await inputParser.validateAsync(detected)

        if (validated.type === 'email-address' && validated.nutzapInfo) {
          const resolution = nostrDirectPayment.resolveWithInfo({
            address: validated.address,
            pubkey: validated.nutzapInfo.pubkey,
            directToken: validated.nutzapInfo,
            ownMintUrls: settings.mints,
            selectedMintUrl: null,
          })

          const decision = resolveSendRoute(resolution, validated)

          switch (decision.kind) {
            case 'advance':
            case 'needs-mint-selection':
              setPendingSend({
                data: decision.data,
                name: contact.name,
                commonMintUrls: decision.commonMintUrls,
              })
              return
            case 'lnurl-fallback':
              break
            case 'error':
              addToast({ type: 'error', message: t(SEND_ROUTE_ERROR_I18N[decision.error]), duration: 3000 })
              return
          }
        }

        // An address with neither ecash info nor LNURL pay has no usable route —
        // fail here instead of on the send screen at an unavailable fee.
        if (validated.type === 'email-address' && !validated.lnurlParams) {
          addToast({ type: 'error', message: t('send.destination.validationFailed'), duration: 3000 })
          return
        }

        setPendingSend({ data: validated, name: contact.name })
      } catch (err) {
        addToast({ type: 'error', message: err instanceof Error ? err.message : t('send.destination.unrecognized'), duration: 3000 })
      }
    } finally {
      setSendingId(null)
    }
  }, [onSendToContact, rels, addToast, t, inputParser, settings.mints, nostrDirectPayment])

  const unblockAndSend = useCallback(async () => {
    if (!blockedSend) return
    setRelationBusy(true)
    try {
      if (!(await runAction(blockedSend.pubkey, 'unblock'))) return
      const { contact } = blockedSend
      setBlockedSend(null)
      void handleSend(contact, true)
    } finally {
      setRelationBusy(false)
    }
  }, [blockedSend, runAction, handleSend])

  const editFriendSection = (contact: Contact) => {
    const pubkey = rels.pubkeyOf(contact)
    const requestedAt = pubkey ? rels.relationOf(pubkey)?.requestedAt : undefined
    return {
      state: rels.stateOf(contact),
      canRequest: !!pubkey,
      expiresAt: requestedAt !== undefined ? requestedAt + RELATION.REQUEST_TTL_MS : undefined,
      onRequest: () => askFriend(contact),
      // The review sheet replaces the edit sheet rather than stacking on it.
      onReview: () => { setShowForm(false); openIncoming(contact) },
      onAct: (action: 'cancel' | 'unfriend' | 'block' | 'unblock') => { if (pubkey) void runAction(pubkey, action) },
    }
  }

  return (
    <div className="h-full bg-background text-foreground flex flex-col pt-safe">
      {/* Header */}
      <header className="relative flex items-center justify-between px-5 h-14 shrink-0">
        <div className="w-10" />
        <h1 className="absolute inset-0 flex items-center justify-center text-subtitle font-semibold text-foreground pointer-events-none">
          {t('contacts.title')}
        </h1>
        <button
          onClick={handleAdd}
          className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-foreground/[0.04] active:bg-foreground/[0.06] transition-colors z-10"
          aria-label={t('contacts.addContact')}
        >
          <Plus className="w-[22px] h-[22px] text-foreground" strokeWidth={1.8} />
        </button>
      </header>

      {/* Search */}
      {contacts.length > 0 && (
        <div className="px-4 pb-2">
          <div className="flex items-center gap-2 px-3 py-2 rounded-card bg-background-card border border-border">
            <Search className="w-4 h-4 text-foreground-muted shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('common.search')}
              className="flex-1 bg-transparent text-body focus:outline-none placeholder:text-foreground-muted"
            />
          </div>
        </div>
      )}

      {/* Contact List */}
      <div className="flex-1 overflow-y-auto pb-app-nav">
        {contacts.length === 0 ? (
          <EmptyState
            icon={<IdentificationIcon className="w-7 h-7" />}
            title={t('contacts.emptyTitle')}
            description={t('contacts.emptyDescription')}
            action={{ label: t('contacts.addContact'), onClick: handleAdd }}
          />
        ) : filtered.length === 0 ? (
          <p className="text-center text-body text-foreground-muted py-12">
            {t('contacts.noResults')}
          </p>
        ) : (
          <div className="bg-background-card">
            {filtered.map((contact) => {
              const isExpanded = expandedId === contact.id
              const isSending = sendingId === contact.id
              const hasPubkey = !!rels.pubkeyOf(contact)
              const view = relationView(rels.stateOf(contact), hasPubkey)
              const isOrphan = contact.id.startsWith('incoming-')
              return (
                <div key={contact.id} className="border-b border-border/40 last:border-b-0">
                  {/* Contact row */}
                  <div className="flex items-center active:bg-foreground/[0.02] transition-colors">
                    <button
                      onClick={() => (isOrphan ? openIncoming(contact) : handleToggle(contact.id))}
                      className="flex-1 min-w-0 flex items-center gap-3 pl-4 py-3.5 text-left"
                    >
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center">
                        <ContactAddressIcon type={hasPubkey ? 'npub' : contact.addressType} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-body font-medium text-foreground truncate">{contact.name}</p>
                        <p className="text-caption text-foreground-muted truncate">{contact.address}</p>
                      </div>
                    </button>
                    <div className="shrink-0 pl-2 pr-4 text-foreground-muted">
                      {view.indicator === 'friend' && <UserCheck className="w-4 h-4" aria-label={t('contacts.relation.friend')} />}
                      {view.indicator === 'blocked' && <Ban className="w-4 h-4" aria-label={t('contacts.relation.blocked')} />}
                      {view.indicator === 'outgoing' && <span className="text-overline">{t('contacts.relation.pending')}</span>}
                      {view.indicator === 'incoming' && <span className="text-overline">{t('contacts.relation.received')}</span>}
                    </div>
                  </div>

                  {/* Accordion actions */}
                  <AnimatePresence>
                    {isExpanded && !isOrphan && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.2, ease: 'easeInOut' }}
                        className="overflow-hidden"
                      >
                        <div className="flex items-center gap-2 px-4 pb-3">
                          <button
                            onClick={() => handleSend(contact)}
                            disabled={isSending}
                            className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-card bg-brand text-white text-caption font-semibold active:opacity-80 transition-opacity disabled:opacity-40 ${view.sendDimmed ? 'opacity-40' : ''}`}
                          >
                            {isSending ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            )}
                            {t('common.send')}
                          </button>
                          {view.showRequest && (
                            <button
                              onClick={() => askFriend(contact)}
                              disabled={!view.canRequest}
                              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-card bg-brand-50 text-foreground text-caption font-semibold active:opacity-80 transition-opacity disabled:opacity-40"
                            >
                              <UserPlus className="w-3.5 h-3.5" strokeWidth={1.5} absoluteStrokeWidth />
                              {t('contacts.relation.add')}
                            </button>
                          )}
                          {view.indicator === 'incoming' && (
                            <button
                              onClick={() => openIncoming(contact)}
                              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-card bg-brand-50 text-foreground text-caption font-semibold active:opacity-80 transition-opacity"
                            >
                              <UserPlus className="w-3.5 h-3.5" strokeWidth={1.5} absoluteStrokeWidth />
                              {t('contacts.relation.review')}
                            </button>
                          )}
                          {view.canCancel && (
                            <button
                              onClick={() => { const pk = rels.pubkeyOf(contact); if (pk) void runAction(pk, 'cancel') }}
                              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-card bg-brand-50 text-foreground text-caption font-semibold active:opacity-80 transition-opacity"
                            >
                              <X className="w-3.5 h-3.5" strokeWidth={1.5} absoluteStrokeWidth />
                              {t('contacts.relation.cancelRequest')}
                            </button>
                          )}
                          <button
                            onClick={() => handleEdit(contact)}
                            aria-label={t('contacts.editContact')}
                            className="flex items-center justify-center w-10 h-10 rounded-card bg-brand-50 active:opacity-80 transition-opacity"
                          >
                            <Pencil className="w-3.5 h-3.5 text-foreground" strokeWidth={1.5} absoluteStrokeWidth />
                          </button>
                        </div>
                        {view.showRequest && !view.canRequest && (
                          <p className="px-4 pb-3 text-overline text-foreground-muted">{t('contacts.relation.needsZappi')}</p>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Form Modal */}
      <ContactFormModal
        isOpen={showForm}
        onClose={() => setShowForm(false)}
        onSave={handleSave}
        contact={editingContact}
        kindOf={rels.kindOf}
        initialAddress={formAddress}
        onDelete={handleDeleteFromForm}
        friend={editingContact ? editFriendSection(editingContact) : undefined}
      />

      <AddContactSheet
        isOpen={showAdd}
        onClose={() => setShowAdd(false)}
        onValue={handleAddValue}
        onShareMine={() => { setShowAdd(false); setShowMyQr(true) }}
      />
      <MyQrSheet
        isOpen={showMyQr}
        onClose={() => setShowMyQr(false)}
        name={settings.lightningAddress ?? shortNpub(myNpub)}
        npub={myNpub}
        link={myNprofile}
      />
      <ScanConfirmSheet key={scanTarget?.pubkey} target={scanTarget} busy={relationBusy} onSave={(n, r) => void saveScanned(n, r)} onClose={() => setScanTarget(null)} />
      <RecentActionBar action={recent} />
      <SavedOfferSheet target={savedOffer} busy={relationBusy} onSend={() => void sendSavedOffer()} onClose={() => setSavedOffer(null)} />

      <FriendRequestSheet target={friendTarget} busy={relationBusy} onConfirm={confirmFriend} onClose={() => setFriendTarget(null)} />
      <IncomingRequestSheet
        target={incomingTarget}
        until={incomingTarget?.until ?? 0}
        busy={relationBusy}
        onAccept={() => void answerIncoming(true)}
        onDecline={() => void answerIncoming(false)}
        onClose={() => setIncomingTarget(null)}
      />

      <UnblockSheet
        target={blockedSend}
        title={t('settings.blockedSendTitle', { name: blockedSend?.name })}
        body={t('settings.blockedSendBody', { name: blockedSend?.name })}
        cancelLabel={t('settings.blockedSendClose')}
        busy={relationBusy}
        onConfirm={() => void unblockAndSend()}
        onClose={() => setBlockedSend(null)}
      />

      {/* Delete Confirm */}
      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title={deleteTarget?.name || ''}
        description={deleteIsFriend ? t('contacts.relation.deleteFriendConfirm', { name: deleteTarget?.name }) : t('contacts.deleteConfirm')}
        confirmLabel={deleteIsFriend ? t('contacts.relation.unfriendAndDelete') : t('common.delete')}
        cancelLabel={t('common.cancel')}
        confirmVariant="destructive"
      />

      {/* Mint Select — after address validation */}
      <MintSelectBottomSheet
        isOpen={!!pendingSend}
        onClose={() => setPendingSend(null)}
        onSelect={(mintUrl) => {
          if (pendingSend) {
            onSendToContact?.(pendingSend.data, pendingSend.name, mintUrl)
            setPendingSend(null)
          }
        }}
        selectedMintUrl={null}
        filterFn={pendingSend?.commonMintUrls
          ? (mint) => pendingSend.commonMintUrls!.some((url) => isSameMintUrl(url, mint.url))
          : undefined}
      />
    </div>
  )
}

export default ContactsScreen
