import { useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { useContacts } from '@/ui/hooks/use-contacts'
import { useRelations } from '@/ui/hooks/use-relations'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { ContactSheetHeader } from '@/ui/screens/Contacts/ContactSheetHeader'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { useMintMetadata } from '@/ui/hooks/use-mint-metadata'
import { useInbox, type InboxItem } from '@/ui/hooks/use-inbox'
import { usePersonName } from '@/ui/hooks/use-person-name'
import { agoLabel, durationLabel } from '@/utils/relative-time'
import { useFormatSats } from '@/utils/format'
import { actionOutcome, shortNpub } from '@/utils/contact-relation'
import { swapOutStageLabel } from '@/ui/utils/swap-out-labels'
import { toNumber } from '@/core/domain/amount'
import type { PendingIncomingReview } from '@/core/types'
import type { IncomingPaymentRequest } from '@/core/domain/friend-payment-request'

type Chip = 'all' | 'request' | 'friend' | 'swap' | 'token'
const CHIPS: { id: Chip; key: string }[] = [
  { id: 'all', key: 'inbox.chipAll' },
  { id: 'request', key: 'inbox.chipRequests' },
  { id: 'friend', key: 'inbox.chipFriends' },
  { id: 'swap', key: 'inbox.chipSwaps' },
  { id: 'token', key: 'inbox.chipTokens' },
]
const inChip = (item: InboxItem, chip: Chip) =>
  chip === 'all' ||
  (chip === 'friend' && (item.kind === 'friend' || item.kind === 'closed-friend')) ||
  (chip === 'request' && (item.kind === 'request' || item.kind === 'closed-request')) ||
  (chip === 'swap' && item.kind === 'swap') ||
  (chip === 'token' && (item.kind === 'token' || item.kind === 'closed-token'))

export interface InboxSheetProps {
  isOpen: boolean
  onClose: () => void
  /** A waiting token was tapped: it opens in the token sheet. */
  onOpenToken: (review: PendingIncomingReview) => void
  /** A swap was tapped. */
  onOpenSwap: () => void
  /** A friend's request to pay was tapped: it opens in the request sheet. */
  onOpenRequest: (request: IncomingPaymentRequest) => void
}

export function InboxSheet({ isOpen, onClose, onOpenToken, onOpenSwap, onOpenRequest }: InboxSheetProps) {
  const { t, i18n } = useTranslation()
  const { relation, crypto } = useServiceRegistry()
  const formatSats = useFormatSats()
  const { active, history } = useInbox(isOpen)
  const addToast = useAppStore((s) => s.addToast)
  const { contacts, isReady: contactsLoaded, createContact, findByAddress } = useContacts()
  const rels = useRelations(contacts)
  const { known, whoIs } = usePersonName()
  const [chip, setChip] = useState<Chip>('all')
  // Requests being answered: a second tap on the same row does nothing until the first settles.
  const answering = useRef(new Set<string>())
  const [answeringKeys, setAnsweringKeys] = useState<string[]>([])
  const mintUrls = [...active, ...history].flatMap((i) =>
    i.kind === 'token' ? [i.review.token.mintUrl] : i.kind === 'closed-token' ? [i.closed.mintUrl] : [],
  )
  const { getDisplayName } = useMintMetadata([...new Set(mintUrls)])

  const rows = (items: InboxItem[]) => items.filter((i) => inChip(i, chip))
  const activeRows = rows(active)
  const historyRows = rows(history)

  const row = (item: InboxItem) => {
    if (item.kind === 'token') {
      const { review } = item
      return (
        <button key={item.id} type="button" onClick={() => onOpenToken(review)} className="flex w-full items-center justify-between gap-3 py-3 text-left">
          <span className="min-w-0">
            <span className="block truncate text-body font-medium text-foreground">{formatSats(toNumber(review.token.amount))}</span>
            <span className="block truncate text-caption text-foreground-muted">{t('inbox.tokenRow', { mint: getDisplayName(review.token.mintUrl) })}</span>
          </span>
          {review.held && <span className="shrink-0 text-caption text-foreground-muted">{t('inbox.held')}</span>}
        </button>
      )
    }
    if (item.kind === 'closed-token') {
      const { closed } = item
      return (
        <div key={item.id} className="flex items-center justify-between gap-3 py-3">
          <span className="min-w-0">
            <span className="block truncate text-body font-medium text-foreground">{formatSats(toNumber(closed.amount))}</span>
            <span className="block truncate text-caption text-foreground-muted">{t('inbox.tokenRow', { mint: getDisplayName(closed.mintUrl) })}</span>
          </span>
          <span className="shrink-0 text-caption text-foreground-muted">{t(closed.outcome === 'received' ? 'inbox.received' : 'inbox.deleted')}</span>
        </div>
      )
    }
    if (item.kind === 'closed-friend') {
      const { answered } = item.relation
      return (
        <div key={item.id} className="flex items-center justify-between gap-3 py-3">
          <span className="min-w-0">
            <span className="block truncate text-body font-medium text-foreground">{t('inbox.friendRow')}</span>
            <span className="block truncate text-caption text-foreground-muted">{whoIs(item.relation.pubkey)}</span>
          </span>
          <span className="shrink-0 text-caption text-foreground-muted">{t(answered?.outcome === 'accepted' ? 'inbox.accepted' : 'inbox.declined')}</span>
        </div>
      )
    }
    if (item.kind === 'friend') {
      const pubkey = item.relation.pubkey
      // Same as the address book: a sender who is not a contact yet becomes one when accepted.
      const answer = async (action: 'accept' | 'decline') => {
        if (answering.current.has(pubkey)) return
        answering.current.add(pubkey)
        setAnsweringKeys([...answering.current])
        // Read before acting: once answered the request no longer counts as incoming.
        const isNew = rels.orphanIncoming.some((r) => r.pubkey === pubkey)
        try {
          let outcome: ReturnType<typeof actionOutcome>
          try {
            outcome = actionOutcome(await relation.act(pubkey, action))
          } catch {
            outcome = 'failed'
          }
          if (outcome === 'failed') {
            addToast({ type: 'error', message: t('contacts.relation.failed'), duration: 3000 })
            return
          }
          // The change is kept; the person is told it did not reach the other side.
          if (outcome === 'kept') addToast({ type: 'error', message: t('contacts.relation.notDelivered'), duration: 4000 })
          if (action !== 'accept' || !isNew) return
          const npub = crypto.encodeNpub(pubkey)
          const name = shortNpub(npub)
          try {
            // A second run (another screen, a retry) must not add the same person twice.
            if (!(await findByAddress(npub))) await createContact({ name, addresses: [npub] })
            addToast({ type: 'success', message: t('contacts.relation.addedContact', { name }), duration: 3000 })
          } catch {
            addToast({ type: 'error', message: t('inbox.acceptedNotSaved'), duration: 4000 })
          }
        } finally {
          answering.current.delete(pubkey)
          setAnsweringKeys([...answering.current])
        }
      }
      // Until the address book and the relations have loaded "is this person a contact?" has no answer yet.
      const locked = !contactsLoaded || !rels.relationOf(pubkey) || answeringKeys.includes(pubkey)
      return (
        <div key={item.id} className="flex items-center justify-between gap-3 py-3">
          <span className="min-w-0">
            <span className="block truncate text-body font-medium text-foreground">{t('inbox.friendRow')}</span>
            <span className="block truncate text-caption text-foreground-muted">{whoIs(pubkey)}</span>
          </span>
          <span className="flex shrink-0 gap-2">
            <Button size="sm" variant="secondary" className="h-11" disabled={locked} onClick={() => void answer('decline')}>{t('inbox.decline')}</Button>
            <Button size="sm" variant="primary" className="h-11" disabled={locked} onClick={() => void answer('accept')}>{t('inbox.accept')}</Button>
          </span>
        </div>
      )
    }
    if (item.kind === 'request' || item.kind === 'closed-request') {
      const { request } = item
      const name = known(request.from)
      const sub = [request.description, agoLabel(Date.now() - request.sentAt, i18n.language)].filter(Boolean).join(' · ')
      const body = (
        <>
          <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-body font-semibold text-foreground">
            {(name ?? '?').trim().charAt(0).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-medium text-foreground">{whoIs(request.from)}</span>
            <span className="block truncate text-caption text-foreground-muted">{sub}</span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-body font-medium text-foreground">{formatSats(request.amount)}</span>
            <span className="block text-caption text-foreground-muted">
              {item.kind === 'request'
                ? t('inbox.request.left', { time: durationLabel(item.leftMs, i18n.language) })
                : t(`inbox.request.${request.status === 'paid' ? 'paid' : request.status === 'declined' ? 'declined' : 'expired'}`)}
            </span>
          </span>
        </>
      )
      return item.kind === 'request' ? (
        <button key={item.id} type="button" onClick={() => onOpenRequest(request)} className="flex min-h-11 w-full items-center gap-3 py-3 text-left">{body}</button>
      ) : (
        <div key={item.id} className="flex items-center gap-3 py-3">{body}</div>
      )
    }
    const { swap } = item
    return (
      <button key={item.id} type="button" onClick={onOpenSwap} className="flex w-full items-center justify-between gap-3 py-3 text-left">
        <span className="min-w-0">
          <span className="block truncate text-body font-medium text-foreground">{formatSats(swap.sendAmount)}</span>
          <span className="block truncate text-caption text-foreground-muted">{t('inbox.swapRow', { status: swapOutStageLabel(swap.stage, t) })}</span>
        </span>
      </button>
    )
  }

  const section = (label: string, items: InboxItem[]) =>
    items.length > 0 && (
      <section>
        <h4 className="pb-1 pt-3 text-caption font-medium text-foreground-muted">{label}</h4>
        {items.map(row)}
      </section>
    )

  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} portal ariaLabelledBy="inbox-title" scrollable={false} sheetClassName="flex h-[calc(100dvh-3rem)] flex-col bg-background-elevated rounded-t-sheet overflow-hidden">
      {/* A fixed, full-height sheet: switching the chip never changes its height. */}
      <div className="flex min-h-0 flex-1 flex-col pt-1 pb-app">
        <ContactSheetHeader id="inbox-title" title={t('inbox.title')} onClose={onClose} />
        <div className="flex gap-2 px-5 pb-2" role="group" aria-label={t('inbox.title')}>
          {CHIPS.map(({ id, key }) => (
            <button
              key={id}
              type="button"
              aria-pressed={chip === id}
              onClick={() => setChip(id)}
              // The tap target is 44px tall; the pill inside stays 32px.
              className="flex h-11 items-center text-caption font-medium transition-colors"
            >
              <span className={`flex h-8 items-center rounded-full px-3 ${chip === id ? 'bg-foreground text-background' : 'bg-foreground/[0.06] text-foreground-muted'}`}>
                {t(key as 'inbox.chipAll')}
              </span>
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5">
          {activeRows.length + historyRows.length === 0 ? (
            <p className="py-10 text-center text-body text-foreground-muted">{t('inbox.empty')}</p>
          ) : (
            <>
              {section(t('inbox.inProgress'), activeRows)}
              {section(t('inbox.history'), historyRows)}
            </>
          )}
        </div>
      </div>
    </BottomSheet>
  )
}
