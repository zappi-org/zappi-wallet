import { useState, type ReactNode } from 'react'
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Hourglass, UserPlus, type LucideIcon } from 'lucide-react'
import { useAnswerFriendRequest } from '@/ui/hooks/use-answer-friend-request'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { ContactSheetHeader } from '@/ui/screens/Contacts/ContactSheetHeader'
import { useMintMetadata } from '@/ui/hooks/use-mint-metadata'
import { useInbox, type InboxItem } from '@/ui/hooks/use-inbox'
import { usePersonName } from '@/ui/hooks/use-person-name'
import { agoLabel, durationLabel } from '@/utils/relative-time'
import { useFormatSats } from '@/utils/format'
import { groupTokens } from '@/ui/utils/token-groups'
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
  /** The category the list starts on (the home card's "see the tokens" link). */
  initialChip?: Chip
}

export function InboxSheet({ isOpen, onClose, onOpenToken, onOpenSwap, onOpenRequest, initialChip = 'all' }: InboxSheetProps) {
  const { t, i18n } = useTranslation()
  const formatSats = useFormatSats()
  const { active, history } = useInbox(isOpen)
  const { answer, locked } = useAnswerFriendRequest()
  const { known, whoIs } = usePersonName()
  const [chip, setChip] = useState<Chip>(initialChip)
  // Each time the sheet opens it starts on its category again (it stays mounted, so closing keeps its animation and focus).
  const [wasOpen, setWasOpen] = useState(isOpen)
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen)
    if (isOpen) setChip(initialChip)
  }
  const mintUrls = [...active, ...history].flatMap((i) =>
    i.kind === 'token' ? [i.review.token.mintUrl] : i.kind === 'closed-token' ? [i.closed.mintUrl] : [],
  )
  const { getDisplayName } = useMintMetadata([...new Set(mintUrls)])

  const rows = (items: InboxItem[]) => items.filter((i) => inChip(i, chip))
  const activeRows = rows(active)
  const historyRows = rows(history)

  // A name the address book gave; a contact saved from a bare key says nothing, so it counts as unknown.
  const senderName = (pubkey?: string) => {
    const saved = pubkey ? known(pubkey) : undefined
    return saved && !saved.startsWith('npub1') ? saved : t('inbox.chip.senderUnknown')
  }

  // One frame for every row (design 31): icon, name over detail, amount over note, and a chevron where a tap opens something.
  const frame = (
    key: string,
    { Icon, tone, name, kind, detail, amount, note, trailing, onOpen }: {
      Icon: LucideIcon
      tone: string
      name: string
      kind?: string
      detail: string
      amount?: string
      note?: string
      trailing?: ReactNode
      onOpen?: () => void
    },
  ) => {
    const body = (
      <>
        <span aria-hidden className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${tone}`}>
          <Icon className="h-5 w-5" strokeWidth={1.5} absoluteStrokeWidth />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-medium text-foreground">{name}</span>
          <span className="block truncate text-caption text-foreground-muted">{detail}</span>
        </span>
        {trailing ?? (
          <span className="shrink-0 text-right">
            <span className="block text-body font-medium text-foreground">{amount}</span>
            {note && <span className="block text-caption text-foreground-muted">{note}</span>}
          </span>
        )}
        {onOpen && <ChevronRight aria-hidden className="h-[18px] w-[18px] shrink-0 text-foreground-muted" strokeWidth={1.5} absoluteStrokeWidth />}
      </>
    )
    return onOpen ? (
      <button key={key} type="button" onClick={onOpen} aria-label={[name, kind, amount].filter(Boolean).join(', ')} className="flex min-h-11 w-full items-center gap-3 py-3 text-left">{body}</button>
    ) : (
      <div key={key} className="flex min-h-11 items-center gap-3 py-3">{body}</div>
    )
  }
  const TONE = {
    request: 'bg-foreground/[0.06] text-foreground',
    token: 'bg-accent-success/10 text-accent-success',
    friend: 'bg-brand-50 text-brand-700',
    swap: 'bg-foreground/[0.06] text-foreground',
  }

  // Waiting tokens from one sender are one row ("3 in a bundle"); a kept token, or one with no sender, stays a row of its own.
  const tokenRows = (items: InboxItem[]) => {
    const waiting = items.flatMap((i) => (i.kind === 'token' && !i.review.held ? [i] : []))
    const groups = groupTokens(waiting).filter((g) => g.items.length > 1)
    const groupOf = (id: string) => groups.find((g) => g.items.some((i) => i.id === id))
    const seen = new Set<string>()
    return items.flatMap((i): ReactNode[] => {
      const group = groupOf(i.id)
      if (!group) return [row(i)]
      if (seen.has(group.key)) return []
      seen.add(group.key)
      const first = group.items[0]
      const mints = new Set(group.items.map((g) => g.review.token.mintUrl)).size
      const total = group.items.reduce((sum, g) => sum + toNumber(g.review.token.amount), 0)
      return [frame(`bundle:${group.key}`, {
        Icon: ArrowDownLeft, tone: TONE.token, name: senderName(first.review.senderPubkey), kind: t('inbox.chipTokens'),
        detail: t('inbox.bundle', { count: group.items.length, mints }), amount: formatSats(total), onOpen: () => onOpenToken(first.review),
      })]
    })
  }

  const row = (item: InboxItem): ReactNode => {
    if (item.kind === 'token') {
      const { review } = item
      return frame(item.id, {
        Icon: ArrowDownLeft, tone: TONE.token, name: senderName(review.senderPubkey), kind: t('inbox.chipTokens'),
        detail: [review.token.memo, getDisplayName(review.token.mintUrl)].filter(Boolean).join(' · '),
        amount: formatSats(toNumber(review.token.amount)), note: review.held ? t('inbox.held') : undefined, onOpen: () => onOpenToken(review),
      })
    }
    if (item.kind === 'closed-token') {
      const { closed } = item
      return frame(item.id, {
        Icon: ArrowDownLeft, tone: TONE.token, name: senderName(closed.senderPubkey),
        detail: [closed.memo, getDisplayName(closed.mintUrl)].filter(Boolean).join(' · '),
        amount: formatSats(toNumber(closed.amount)), note: t(closed.outcome === 'received' ? 'inbox.received' : 'inbox.deleted'),
      })
    }
    if (item.kind === 'closed-friend') {
      const { answered } = item.relation
      return frame(item.id, {
        Icon: UserPlus, tone: TONE.friend, name: whoIs(item.relation.pubkey), detail: t('inbox.friendRow'),
        trailing: <span className="shrink-0 text-caption text-foreground-muted">{t(answered?.outcome === 'accepted' ? 'inbox.accepted' : 'inbox.declined')}</span>,
      })
    }
    if (item.kind === 'friend') {
      const pubkey = item.relation.pubkey
      const isLocked = locked(pubkey)
      return frame(item.id, {
        Icon: UserPlus, tone: TONE.friend, name: whoIs(pubkey), detail: `${t('inbox.friendRow')} · ${agoLabel(Date.now() - item.at, i18n.language)}`,
        trailing: (
          <span className="flex shrink-0 gap-2">
            <Button size="sm" variant="secondary" className="h-11" disabled={isLocked} onClick={() => void answer(pubkey, 'decline')}>{t('inbox.decline')}</Button>
            <Button size="sm" variant="primary" className="h-11" disabled={isLocked} onClick={() => void answer(pubkey, 'accept')}>{t('inbox.accept')}</Button>
          </span>
        ),
      })
    }
    if (item.kind === 'request' || item.kind === 'closed-request') {
      const { request } = item
      return frame(item.id, {
        Icon: ArrowUpRight, tone: TONE.request, name: whoIs(request.from), kind: t('inbox.chipRequests'),
        detail: [request.description, agoLabel(Date.now() - request.sentAt, i18n.language)].filter(Boolean).join(' · '),
        amount: formatSats(request.amount),
        note: item.kind === 'request'
          ? t('inbox.request.left', { time: durationLabel(item.leftMs, i18n.language) })
          : t(`inbox.request.${request.status === 'paid' ? 'paid' : request.status === 'declined' ? 'declined' : 'expired'}`),
        onOpen: item.kind === 'request' ? () => onOpenRequest(request) : undefined,
      })
    }
    const { swap } = item
    return frame(item.id, {
      Icon: Hourglass, tone: TONE.swap, name: t('inbox.chipSwaps'), detail: swapOutStageLabel(swap.stage, t), amount: formatSats(swap.sendAmount), onOpen: onOpenSwap,
    })
  }

  const section = (label: string | null, items: ReactNode[]) =>
    items.length > 0 && (
      <section>
        {label && <h4 className="pb-1 pt-3 text-caption font-medium text-foreground-muted">{label}</h4>}
        {items}
      </section>
    )
  // Requests that end soonest first, tokens newest first; the "All" tab names each group, the others are one kind already.
  const kindOf = (kind: InboxItem['kind']) => active.filter((i) => i.kind === kind)
  const groupRows = (chipId: 'request' | 'token' | 'friend' | 'swap') => {
    if (chip !== 'all' && chip !== chipId) return []
    if (chipId === 'request') return kindOf('request').sort((a, b) => (a.kind === 'request' && b.kind === 'request' ? a.request.expiresAt - b.request.expiresAt : 0)).map(row)
    if (chipId === 'token') return tokenRows(kindOf('token').sort((a, b) => b.at - a.at))
    return kindOf(chipId).map(row)
  }
  const headed = (chipId: 'request' | 'token' | 'friend' | 'swap', label: string) => section(chip === 'all' ? label : null, groupRows(chipId))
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
              {headed('request', t('inbox.group.requests'))}
              {headed('token', t('inbox.group.tokens'))}
              {headed('friend', t('inbox.group.friends'))}
              {headed('swap', t('inbox.group.swaps'))}
              {section(t('inbox.history'), historyRows.map(row))}
            </>
          )}
        </div>
      </div>
    </BottomSheet>
  )
}
