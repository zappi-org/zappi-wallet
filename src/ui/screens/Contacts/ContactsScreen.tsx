import { useState, useCallback, useMemo } from 'react'
import { InboxButton } from '@/ui/components/common/InboxButton'
import { Plus, Search, Pencil, ArrowUpRight, ArrowDownLeft, Loader2, UserPlus, UserCheck, Ban, X } from 'lucide-react'
import { IdentificationIcon } from '@heroicons/react/24/outline'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion } from 'motion/react'
import { EmptyState } from '@/ui/components/common/EmptyState'
import { ConfirmDialog } from '@/ui/components/common/ConfirmDialog'
import { MintSelectBottomSheet } from '@/ui/components/payment/MintSelectBottomSheet'
import { ContactFormModal } from './ContactFormModal'
import { useInputParser } from '@/ui/hooks/use-input-parser'
import type { ValidatedData } from '@/core/domain/input-types'
import { classifyAddress } from '@/core/domain/contact'
import { resolveSendRoute, resolveDirectPaymentOrLookupFailure, SEND_ROUTE_ERROR_I18N } from '@/core/domain/send-route-resolution'
import { useAppStore } from '@/store'
import { mintsToSendFrom } from '@/store/selectors'
import { isSameMintUrl } from '@/utils/url'
import { useContacts } from '@/ui/hooks/use-contacts'
import type { ContactListItem as Contact } from '@/ui/hooks/use-contacts'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { ContactAddressIcon } from '@/ui/components/payment/RecipientEndpointIcon'
import { useRelations } from '@/ui/hooks/use-relations'
import { RecentActionBar } from './RecentActionBar'
import { useRecentAction } from '@/ui/hooks/use-recent-action'
import { RequestPaymentScreen } from './RequestPaymentScreen'
import { FriendRequestSheet, IncomingRequestSheet, UnblockSheet, type RelationSheetTarget } from './RelationSheets'
import { actionOutcome, contactPubkey, notDeliveredKey, relationView, shortNpub, type ActionOutcome } from '@/utils/contact-relation'
import { defaultRoute, groupRoutes, preselectedRoute, type SendRoute } from '@/utils/send-routes'
import { classifyScan, offersFriendRequest } from '@/utils/contact-add'
import { SendRouteSheet, type RouteChoice, type RouteSheetTarget } from './SendRouteSheet'
import { AddContactSheet, MyQrSheet, SavedOfferSheet, ScanConfirmSheet } from './AddContactSheets'
import { RELATION } from '@/core/constants'

/** A send address checked and ready: what the send screen needs, and the mints both sides share when that narrows them. */
interface Prepared { data: ValidatedData; commonMintUrls?: string[] }
type PrepareResult = { ok: true; prepared: Prepared } | { ok: false; message: string }

export interface ContactsScreenProps {
  /** Called with validated data + contact name + selected mint when send is confirmed */
  onSendToContact?: (validatedData: ValidatedData, displayName: string, mintUrl: string) => void
  onOpenInbox?: () => void
}

export function ContactsScreen({ onSendToContact, onOpenInbox }: ContactsScreenProps) {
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
  // Bumped to start the open form over (an address that is someone else's becomes a contact of its own).
  const [formRestart, setFormRestart] = useState(0)
  const [scanTarget, setScanTarget] = useState<{ pubkey: string; npub: string; hints: string[] } | null>(null)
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
  const [requestTarget, setRequestTarget] = useState<RelationSheetTarget | null>(null)
  const [pendingSend, setPendingSend] = useState<{ data: ValidatedData; name: string; commonMintUrls?: string[] } | null>(null)
  const [routeChoice, setRouteChoice] = useState<{ contact: Contact; routes: SendRoute[]; sheet: RouteSheetTarget; prepared: Map<string, Prepared> } | null>(null)

  // A request from someone not in the address book gets a row of its own, named by short npub.
  const orphanRows = useMemo<Contact[]>(() => rels.orphanIncoming.map((r) => {
    const npub = rels.npubOf(r.pubkey)
    return {
      id: `incoming-${r.pubkey}`, name: t('contacts.unnamed'), address: npub, addressType: 'npub',
      addresses: [{ id: r.pubkey, value: npub, type: 'npub' }], createdAt: 0, updatedAt: 0,
    }
  }), [rels, t])

  const filtered = useMemo(() => {
    if (!searchQuery.trim()) return [...orphanRows, ...contacts]
    const q = searchQuery.toLowerCase()
    return contacts.filter(
      (c) => c.name.toLowerCase().includes(q) || c.address.toLowerCase().includes(q)
    )
  }, [contacts, orphanRows, searchQuery])

  const handleSave = useCallback(async (data: { name: string; addresses: string[]; defaultAddress: string | null }) => {
    if (editingContact) {
      await updateContact(editingContact.id, data)
    } else {
      await createContact({ name: data.name, addresses: data.addresses })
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
  const runAction = useCallback(async (pubkey: string, action: Parameters<typeof rels.act>[1], hints?: string[]): Promise<ActionOutcome> => {
    try {
      const result = await rels.act(pubkey, action, hints)
      const outcome = actionOutcome(result)
      if (outcome === 'failed') relationFailed()
      // The change is kept, so the screen shows it; the person is told it did not reach the other side.
      else if (outcome === 'kept') addToast({ type: 'error', message: t(notDeliveredKey(result)), duration: 4000 })
      return outcome
    } catch {
      relationFailed()
      return 'failed'
    }
  }, [rels, relationFailed, addToast, t])

  const askFriend = useCallback((contact: Contact) => {
    const pubkey = rels.pubkeyOf(contact)
    if (!pubkey) return
    // The edit screen sits above the sheet, so it closes first.
    setShowForm(false)
    setFriendTarget({ pubkey, name: contact.name, npub: rels.npubOf(pubkey) })
  }, [rels])

  const askPayment = useCallback((contact: Contact) => {
    const pubkey = rels.pubkeyOf(contact)
    if (pubkey) setRequestTarget({ pubkey, name: contact.name, npub: rels.npubOf(pubkey) })
  }, [rels])

  const confirmFriend = useCallback(async () => {
    if (!friendTarget) return
    setRelationBusy(true)
    try {
      if (await runAction(friendTarget.pubkey, 'request') === 'sent') {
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
    const { pubkey, npub, isContact } = incomingTarget
    setRelationBusy(true)
    try {
      if (await runAction(pubkey, accept ? 'accept' : 'decline') === 'failed') return
      if (accept && !isContact) {
        // Named after its key, as the inbox does: the row's own name is the translated "unnamed".
        const saved = shortNpub(npub)
        await createContact({ name: saved, addresses: [npub] })
        showRecent(t('contacts.relation.addedContact', { name: saved }))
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
      if (pubkey && await runAction(pubkey, 'unfriend') === 'failed') return
    }
    await deleteContactById(deleteTarget.id)
    setDeleteTarget(null)
    setExpandedId(null)
  }, [deleteTarget, deleteIsFriend, rels, runAction, deleteContactById])

  const handleEdit = useCallback((contact: Contact) => {
    setFormAddress('')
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
      setScanTarget({ pubkey: outcome.pubkey, npub: rels.npubOf(outcome.pubkey), hints: outcome.hints })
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
      if (request && await runAction(scanTarget.pubkey, 'request', scanTarget.hints) === 'sent') {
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
      if (await runAction(savedOffer.pubkey, 'request') === 'sent') {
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

  /** Checks one address the way a send needs it: who can receive, and by which way. Says why not, or what to send. */
  const prepareAddress = useCallback(async (address: string, skipBlockedCheck: boolean): Promise<PrepareResult> => {
    const fail = (message: string): PrepareResult => ({ ok: false, message })
    if (rels.kindOf(address) === 'npub') {
      // No catch guards this branch, so a rejected lookup (relay down, malformed npub) would only clear the
      // spinner and leave the tap silent — route it through the same domain error instead.
      const resolution = await resolveDirectPaymentOrLookupFailure(() =>
        nostrDirectPayment.resolve({ address, ownMintUrls: mintsToSendFrom(settings.mints, useAppStore.getState().balance.byMint, useAppStore.getState().swapOutInFlightByMint ?? {}), selectedMintUrl: null }),
      )
      const decision = resolveSendRoute(resolution)
      if (decision.kind === 'error') return fail(t(SEND_ROUTE_ERROR_I18N[decision.error]))
      // Without a looked-up address there is no LNURL to fall back on.
      if (decision.kind === 'lnurl-fallback') return fail(t('send.destination.unrecognized'))
      return { ok: true, prepared: { data: decision.data, commonMintUrls: decision.commonMintUrls } }
    }

    const detected = inputParser.detectAndClassify(address)
    if (detected.type === 'unknown') return fail(t('send.destination.unrecognized'))
    try {
      const validated = await inputParser.validateAsync(detected)

      if (validated.type === 'email-address' && validated.nutzapInfo) {
        // A NIP-05 name not looked up yet counts as an LNURL address; the block is checked on the person it turns out to name.
        if (!skipBlockedCheck && rels.relationOf(validated.nutzapInfo.pubkey)?.state === 'blocked') {
          return fail(t('contacts.send.zappiBlocked'))
        }
        const resolution = nostrDirectPayment.resolveWithInfo({
          address: validated.address,
          pubkey: validated.nutzapInfo.pubkey,
          directToken: validated.nutzapInfo,
          ownMintUrls: mintsToSendFrom(settings.mints, useAppStore.getState().balance.byMint, useAppStore.getState().swapOutInFlightByMint ?? {}),
          selectedMintUrl: null,
        })
        const decision = resolveSendRoute(resolution, validated)
        if (decision.kind === 'error') return fail(t(SEND_ROUTE_ERROR_I18N[decision.error]))
        if (decision.kind !== 'lnurl-fallback') {
          return { ok: true, prepared: { data: decision.data, commonMintUrls: decision.commonMintUrls } }
        }
      }

      // An address with neither ecash info nor LNURL pay has no usable route —
      // fail here instead of on the send screen at an unavailable fee.
      if (validated.type === 'email-address' && !validated.lnurlParams) return fail(t('send.destination.validationFailed'))
      return { ok: true, prepared: { data: validated } }
    } catch (err) {
      return fail(err instanceof Error ? err.message : t('send.destination.unrecognized'))
    }
  }, [rels, nostrDirectPayment, settings.mints, inputParser, t])

  const startSend = useCallback((contact: Contact, prepared: Prepared) => {
    setPendingSend({ data: prepared.data, name: contact.name, commonMintUrls: prepared.commonMintUrls })
  }, [])

  /** The text under a row: how it arrives, what it costs, or why it cannot be chosen. */
  const routeHint = useCallback((route: SendRoute, stranger: boolean) => {
    if (route.kind === 'zappi') {
      if (route.blocked) return t('contacts.send.zappiBlocked')
      return t(route.state === 'friend' ? 'contacts.send.zappiFriend' : 'contacts.send.zappiStranger')
    }
    if (route.kind === 'lnurl') return t(stranger ? 'contacts.send.lnurlStranger' : 'contacts.send.lnurlFriend')
    return ''
  }, [t])

  const handleSend = useCallback(async (contact: Contact, skipBlockedCheck = false) => {
    if (!onSendToContact) return
    // Right after an unblock the screen still holds the old state, so a blocked person counts as not blocked.
    const routes = groupRoutes({
      addresses: contact.addresses,
      kindOf: rels.kindOf,
      pubkeyOf: (value) => rels.pubkeyOf({ addresses: contact.addresses.filter((a) => a.value === value) }),
      stateOf: (pubkey) => {
        const state = rels.relationOf(pubkey)?.state
        return skipBlockedCheck && state === 'blocked' ? 'none' : state
      },
    })
    if (routes.length === 0) {
      addToast({ type: 'error', message: t('send.destination.unrecognized'), duration: 3000 })
      return
    }
    // T3: a blocked person cannot be paid by zappi address; with nothing else to send to, unblocking comes first.
    const blockedRoute = routes.find((r) => r.blocked)
    if (blockedRoute?.pubkey && routes.every((r) => r.blocked)) {
      setBlockedSend({ pubkey: blockedRoute.pubkey, name: contact.name, npub: rels.npubOf(blockedRoute.pubkey), contact })
      return
    }

    setSendingId(contact.id)
    try {
      // Every way is checked first: one that cannot receive is left out, so the person is never asked about it.
      const checked = await Promise.all(
        routes.filter((r) => !r.blocked).map(async (route) => ({ route, result: await prepareAddress(route.address, skipBlockedCheck) })),
      )
      const usable = checked.flatMap((c) => (c.result.ok ? [{ route: c.route, prepared: c.result.prepared }] : []))
      if (usable.length === 0) {
        if (blockedRoute?.pubkey) {
          setBlockedSend({ pubkey: blockedRoute.pubkey, name: contact.name, npub: rels.npubOf(blockedRoute.pubkey), contact })
          return
        }
        const failure = checked.find((c) => !c.result.ok)?.result
        addToast({ type: 'error', message: failure && !failure.ok ? failure.message : t('send.destination.unrecognized'), duration: 3000 })
        return
      }

      const prepared = new Map(usable.map((u) => [u.route.id, u.prepared]))
      const rows = routes.filter((r) => r.blocked || prepared.has(r.id))
      const chosen = defaultRoute(routes, contact.defaultAddressId)
      if (chosen && prepared.has(chosen.id)) { startSend(contact, prepared.get(chosen.id)!); return }
      if (rows.length === 1) { startSend(contact, usable[0].prepared); return }

      const stranger = rows.some((r) => r.kind === 'zappi' && !r.blocked && r.state !== 'friend')
      const choices: RouteChoice[] = rows.map((r) => ({
        id: r.id, title: r.label, hint: routeHint(r, stranger), kind: r.kind, disabled: r.blocked,
      }))
      setRouteChoice({
        contact, routes, prepared,
        sheet: {
          name: contact.name,
          rows: choices,
          selectedId: preselectedRoute(rows.filter((r) => prepared.has(r.id)))?.id ?? usable[0].route.id,
          sameKind: new Set(rows.map((r) => r.kind)).size === 1,
        },
      })
    } finally {
      setSendingId(null)
    }
  }, [onSendToContact, rels, addToast, t, prepareAddress, startSend, routeHint])

  const chooseRoute = useCallback(async (routeId: string, remember: boolean) => {
    if (!routeChoice) return
    const { contact, routes, prepared } = routeChoice
    const route = routes.find((r) => r.id === routeId)
    const ready = prepared.get(routeId)
    setRouteChoice(null)
    if (!route || !ready) return
    if (remember) {
      // Failing to remember the choice must not stop the send the person just asked for.
      await updateContact(contact.id, { name: contact.name, addresses: contact.addresses.map((a) => a.value), defaultAddress: route.address }).catch(() => undefined)
    }
    startSend(contact, ready)
  }, [routeChoice, updateContact, startSend])

  const unblockAndSend = useCallback(async () => {
    if (!blockedSend) return
    setRelationBusy(true)
    try {
      if (await runAction(blockedSend.pubkey, 'unblock') === 'failed') return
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
      <header className="relative flex items-center px-5 h-14 shrink-0">
        {/* Title sits in the space left of the chips and truncates, so it can never run under them on a narrow screen. */}
        <h1 className="min-w-0 flex-1 truncate pr-2 text-subtitle font-semibold text-foreground">
          {t('contacts.title')}
        </h1>
        <div className="flex shrink-0 items-center gap-2">
          {onOpenInbox && <InboxButton onClick={onOpenInbox} label={t('inbox.openChip')} />}
          <button
            onClick={handleAdd}
            className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-brand-50 px-3 text-caption font-medium text-brand-700 transition-colors active:opacity-80"
            aria-label={t('contacts.addContact')}
          >
            <Plus className="h-[18px] w-[18px] text-brand-700" strokeWidth={1.5} absoluteStrokeWidth />
            <span className="whitespace-nowrap">{t('inbox.addChip')}</span>
          </button>
        </div>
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
        {contacts.length === 0 && orphanRows.length === 0 ? (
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
                          {view.indicator === 'friend' && (
                            <button
                              onClick={() => askPayment(contact)}
                              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-card bg-brand-50 text-foreground text-caption font-semibold active:opacity-80 transition-opacity"
                            >
                              <ArrowDownLeft className="w-3.5 h-3.5" strokeWidth={1.5} absoluteStrokeWidth />
                              {t('contacts.request.button')}
                            </button>
                          )}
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
        onClose={() => { setShowForm(false); setFormAddress('') }}
        onSave={handleSave}
        contact={editingContact}
        kindOf={rels.kindOf}
        initialAddress={formAddress}
        pubkeyOf={(values) => rels.pubkeyOf({ addresses: values.map((value) => ({ id: '', value, type: classifyAddress(value) })) })}
        restartKey={formRestart}
        onAddAsNewContact={(address) => { setEditingContact(null); setFormAddress(address); setFormRestart((n) => n + 1) }}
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
      <SendRouteSheet target={routeChoice?.sheet ?? null} onNext={(id, remember) => void chooseRoute(id, remember)} onClose={() => setRouteChoice(null)} />
      <SavedOfferSheet target={savedOffer} busy={relationBusy} onSend={() => void sendSavedOffer()} onClose={() => setSavedOffer(null)} />

      <RequestPaymentScreen
        target={requestTarget}
        mints={settings.mints}
        onSent={(name) => { setRequestTarget(null); showRecent(t('contacts.request.sent', { name })) }}
        onClose={() => setRequestTarget(null)}
      />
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
