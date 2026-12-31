import { useState } from 'react'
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
import { useFormatSats } from '@/utils/format'
import { actionOutcome, shortNpub } from '@/utils/contact-relation'
import { swapOutStageLabel } from '@/ui/utils/swap-out-labels'
import { toNumber } from '@/core/domain/amount'
import type { PendingIncomingReview } from '@/core/types'

type Chip = 'all' | 'friend' | 'swap' | 'token'
const CHIPS: { id: Chip; key: string }[] = [
  { id: 'all', key: 'inbox.chipAll' },
  { id: 'friend', key: 'inbox.chipFriends' },
  { id: 'swap', key: 'inbox.chipSwaps' },
  { id: 'token', key: 'inbox.chipTokens' },
]
const inChip = (item: InboxItem, chip: Chip) =>
  chip === 'all' ||
  (chip === 'friend' && (item.kind === 'friend' || item.kind === 'closed-friend')) ||
  (chip === 'swap' && item.kind === 'swap') ||
  (chip === 'token' && (item.kind === 'token' || item.kind === 'closed-token'))

export interface InboxSheetProps {
  isOpen: boolean
  onClose: () => void
  /** A waiting token was tapped: it opens in the token sheet. */
  onOpenToken: (review: PendingIncomingReview) => void
  /** A swap was tapped. */
  onOpenSwap: () => void
}

export function InboxSheet({ isOpen, onClose, onOpenToken, onOpenSwap }: InboxSheetProps) {
  const { t } = useTranslation()
  const { relation, crypto } = useServiceRegistry()
  const formatSats = useFormatSats()
  const { active, history } = useInbox(isOpen)
  const addToast = useAppStore((s) => s.addToast)
  const { contacts, createContact } = useContacts()
  const rels = useRelations(contacts)
  const [chip, setChip] = useState<Chip>('all')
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
            <span className="block truncate text-caption text-foreground-muted">{shortNpub(crypto.encodeNpub(item.relation.pubkey))}</span>
          </span>
          <span className="shrink-0 text-caption text-foreground-muted">{t(answered?.outcome === 'accepted' ? 'inbox.accepted' : 'inbox.declined')}</span>
        </div>
      )
    }
    if (item.kind === 'friend') {
      const pubkey = item.relation.pubkey
      // Same as the address book: a sender who is not a contact yet becomes one when accepted.
      const answer = async (action: 'accept' | 'decline') => {
        const isNew = rels.orphanIncoming.some((r) => r.pubkey === pubkey)
        try {
          if (actionOutcome(await relation.act(pubkey, action)) === 'failed' || action !== 'accept' || !isNew) return
          const npub = crypto.encodeNpub(pubkey)
          const name = shortNpub(npub)
          await createContact({ name, addresses: [npub] })
          addToast({ type: 'success', message: t('contacts.relation.addedContact', { name }), duration: 3000 })
        } catch {
          // the answer is kept either way; a missing contact can be added by hand
        }
      }
      return (
        <div key={item.id} className="flex items-center justify-between gap-3 py-3">
          <span className="min-w-0">
            <span className="block truncate text-body font-medium text-foreground">{t('inbox.friendRow')}</span>
            <span className="block truncate text-caption text-foreground-muted">{shortNpub(crypto.encodeNpub(pubkey))}</span>
          </span>
          <span className="flex shrink-0 gap-2">
            <Button size="sm" variant="secondary" onClick={() => void answer('decline')}>{t('inbox.decline')}</Button>
            <Button size="sm" variant="primary" onClick={() => void answer('accept')}>{t('inbox.accept')}</Button>
          </span>
        </div>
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
    <BottomSheet isOpen={isOpen} onClose={onClose} portal sheetClassName="bg-background-elevated rounded-t-sheet overflow-hidden">
      <div className="pt-1 pb-app">
        <ContactSheetHeader id="inbox-title" title={t('inbox.title')} onClose={onClose} />
        <div className="flex gap-2 px-5 pb-2" role="group" aria-label={t('inbox.title')}>
          {CHIPS.map(({ id, key }) => (
            <button
              key={id}
              type="button"
              aria-pressed={chip === id}
              onClick={() => setChip(id)}
              className={`h-8 rounded-full px-3 text-caption font-medium transition-colors ${chip === id ? 'bg-foreground text-background' : 'bg-foreground/[0.06] text-foreground-muted'}`}
            >
              {t(key as 'inbox.chipAll')}
            </button>
          ))}
        </div>
        <div className="max-h-[60dvh] overflow-y-auto px-5">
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
