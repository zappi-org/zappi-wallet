import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowDownLeft, Check, UserPlus } from 'lucide-react'
import { InboxButton } from '@/ui/components/common/InboxButton'
import { HomeChipCard } from '@/ui/components/wallet/HomeChipCard'
import { PILL_SHADOW, SwapOutStatusPill, type SwapOutStatusPillProps } from '@/ui/components/wallet/SwapOutStatusPill'
import { useAnswerFriendRequest } from '@/ui/hooks/use-answer-friend-request'
import { useInbox } from '@/ui/hooks/use-inbox'
import { usePersonName } from '@/ui/hooks/use-person-name'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { useAppStore } from '@/store'
import { isSameMintUrl } from '@/core/domain/mint-url'
import { shortNpub } from '@/utils/contact-relation'
import { useFormatSats } from '@/utils/format'
import { appOpenedAt } from '@/ui/utils/app-opened-at'
import { groupTokens } from '@/ui/utils/token-groups'
import { durationLabel } from '@/utils/relative-time'
import type { IncomingPaymentRequest } from '@/core/domain/friend-payment-request'
import type { PendingIncomingReview } from '@/core/types'
import { toNumber } from '@/core/domain/amount'

/** A request, a friend request or a token stays in words this long after it arrives, then it is only the icon's dot. */
export const PHRASE_MS = 8000
export interface HomeInboxChipProps {
  /** The swap the chip already shows, with its handlers; the swap's own rules (one at a time, a finished one until confirmed) stay with it. */
  swap: SwapOutStatusPillProps | null
  /** `chip` opens the inbox on that category. */
  onOpenInbox: (chip?: 'token') => void
  /** The request sheet: from a request card's Send, or its text. */
  onOpenRequest: (request: IncomingPaymentRequest) => void
  /** Send on a request card: straight to the send confirmation, not through the request sheet. */
  onPayRequest: (request: IncomingPaymentRequest) => void
  /** The token sheet: from a token card's text, and its Receive when the mint is not used yet. */
  onOpenToken: (review: PendingIncomingReview) => void
  /** A token card's Receive on a known mint: receives it now. Shows its own errors and throws. */
  onReceiveToken: (review: PendingIncomingReview) => Promise<void>
  /** A request card's Delete: deletes it with the undo bar. Shows its own errors and throws. */
  onDeleteRequest: (request: IncomingPaymentRequest) => Promise<void>
}

type Card = { kind: 'request' | 'token' | 'friend'; key: string }

/**
 * The home header's one chip (design 07, 10, 19): a phrase zone on the left when something waits, a thin
 * divider, and the inbox icon zone. With several alerts only the most urgent is in words (a friend's token
 * that was just taken in, then a request that ends soonest, the swap, a friend request, tokens) and a number counts
 * the waiting ones; the number opens the inbox. A phrase opens a card with that alert's actions.
 */
export function HomeInboxChip({ swap, onOpenInbox, onOpenRequest, onPayRequest, onOpenToken, onReceiveToken, onDeleteRequest }: HomeInboxChipProps) {
  const { t, i18n } = useTranslation()
  const formatSats = useFormatSats()
  const reduce = useReducedMotion()
  const { active } = useInbox(false)
  const { known } = usePersonName()
  const { crypto, eventBus } = useServiceRegistry()
  const mints = useAppStore((st) => st.settings.mints)
  const [card, setCard] = useState<Card | null>(null)
  const [openedAt] = useState(() => appOpenedAt())
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  // A friend's token that arrived and was taken in on its own: shown green for PHRASE_MS, not counted.
  const [done, setDone] = useState<{ id: string; sender?: string; amount: number } | null>(null)
  useEffect(() => {
    const off: unknown = eventBus?.on?.('transfer:settled', (event) => {
      const { transfer } = event.payload
      const ref = transfer.transportRef as { type?: string; protocol?: string; sender?: string } | undefined
      if (transfer.direction !== 'incoming' || ref?.type !== 'nostr-giftwrap' || ref.protocol !== 'ecash') return
      setDone({ id: transfer.id, sender: ref.sender, amount: transfer.amount ?? 0 })
    })
    return typeof off === 'function' ? (off as () => void) : undefined
  }, [eventBus])
  const doneId = done?.id
  useEffect(() => {
    if (!doneId) return
    const timer = setTimeout(() => setDone(null), PHRASE_MS)
    return () => clearTimeout(timer)
  }, [doneId])

  const requests = useMemo(() => active.flatMap((i) => (i.kind === 'request' ? [i] : [])), [active])
  const friends = useMemo(() => active.flatMap((i) => (i.kind === 'friend' ? [i] : [])), [active])
  // Tokens waiting for an answer (a kept one is not), grouped by who sent them: "7 tokens" from one person is one phrase.
  const tokens = useMemo(() => active.flatMap((i) => (i.kind === 'token' && !i.review.held ? [i] : [])), [active])
  const tokenGroups = useMemo(() => {
    return groupTokens(tokens).map(({ key, items }) => ({ key, items, latest: items.reduce((a, b) => (b.at > a.at ? b : a)) }))
  }, [tokens])

  const cardRequest = card?.kind === 'request' ? requests.find((r) => r.request.id === card.key) : undefined
  const cardTokens = card?.kind === 'token' ? tokenGroups.find((g) => g.key === card.key) : undefined
  const cardFriend = card?.kind === 'friend' ? friends.find((f) => f.relation.pubkey === card.key) : undefined
  const cardOpen = !!(cardRequest || cardTokens || cardFriend)

  // Words fold away PHRASE_MS after arrival: the clock wakes up exactly when the next one is due.
  const deadlines = [...requests, ...friends, ...tokens].map((i) => i.at + PHRASE_MS).concat(openedAt + PHRASE_MS)
  const deadlineKey = deadlines.join(',')
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const next = Math.min(...deadlines.filter((d) => d > Date.now()))
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => setNow(Date.now()), next - Date.now() + 1)
    return () => clearTimeout(timer)
    // deadlineKey stands for deadlines
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadlineKey])
  const latestAt = Math.max(...[...requests, ...friends, ...tokens].map((i) => i.at))
  const opening = now - openedAt >= 0 && now - openedAt < PHRASE_MS
  const fresh = (at: number) => now - at < PHRASE_MS || (opening && at === latestAt)

  // An open card keeps its own notification in words, whatever else arrives or folds meanwhile.
  const request = cardRequest ?? (cardOpen ? undefined : requests.filter((r) => fresh(r.at)).sort((a, b) => a.request.expiresAt - b.request.expiresAt)[0])
  const friend = cardFriend ?? (cardOpen ? undefined : friends.find((f) => fresh(f.at)))
  const tokenGroup = cardTokens ?? (cardOpen ? undefined : tokenGroups.filter((g) => fresh(g.latest.at)).sort((a, b) => b.latest.at - a.latest.at)[0])
  const showDone = done && !cardOpen
  const lead = showDone ? 'done' : request ? 'request' : cardOpen ? (friend ? 'friend' : tokenGroup ? 'token' : null) : swap ? 'swap' : friend ? 'friend' : tokenGroup ? 'token' : null
  const total = requests.length + friends.length + tokens.length + (swap ? 1 : 0)

  // A contact saved from a bare key is named after that key: it says nothing, so it counts as unnamed.
  const nameOf = (pubkey?: string) => {
    const saved = pubkey ? known(pubkey) : undefined
    return saved && !saved.startsWith('npub1') ? saved : t('inbox.chip.unnamed')
  }
  // Someone not in the address book (or saved only as their bare key) is "sender unknown".
  const senderOf = (pubkey?: string) => {
    const saved = pubkey ? known(pubkey) : undefined
    return saved && !saved.startsWith('npub1') ? saved : t('inbox.chip.senderUnknown')
  }

  const phrase =
    lead === 'done' && done ? t('inbox.chip.done', { name: nameOf(done.sender), amount: formatSats(done.amount) })
    : lead === 'request' && request ? t('inbox.chip.request', { name: nameOf(request.request.from), amount: formatSats(request.request.amount) })
    : lead === 'friend' && friend ? t('inbox.chip.friend', { name: nameOf(friend.relation.pubkey) })
    : lead === 'token' && tokenGroup
      ? tokenGroup.items.length > 1
        ? t('inbox.chip.tokens', { who: senderOf(tokenGroup.latest.review.senderPubkey), count: tokenGroup.items.length })
        : t('inbox.chip.token', { who: senderOf(tokenGroup.latest.review.senderPubkey), amount: formatSats(toNumber(tokenGroup.latest.review.token.amount)) })
      : ''

  // The number says how many wait; without it the icon's dot does, even while a phrase is out.
  const counted = !!lead && (lead === 'done' ? total >= 1 : total > 1)

  const tail = (
    <>
      {counted && (
        <button
          type="button"
          onClick={() => onOpenInbox()}
          aria-label={t('inbox.chip.all', { count: total })}
          className="relative mr-1.5 flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand px-1.5 text-overline font-semibold text-white before:absolute before:-inset-2.5 before:content-['']"
        >
          {total}
        </button>
      )}
      {lead && <span aria-hidden className="mr-0.5 h-4 w-px shrink-0 bg-foreground/10" />}
      <InboxButton onClick={() => onOpenInbox()} compact dot={counted ? false : undefined} />
    </>
  )

  const status = <span role="status" className="sr-only">{phrase}</span>

  if (lead === 'swap' && swap) {
    return <>{status}<SwapOutStatusPill {...swap} tail={tail} /></>
  }

  const Icon = lead === 'done' ? Check : lead === 'friend' ? UserPlus : ArrowDownLeft
  const open =
    lead === 'request' && request ? () => { setNow(Date.now()); setCard({ kind: 'request', key: request.request.id }) }
    : lead === 'token' && tokenGroup ? () => setCard({ kind: 'token', key: tokenGroup.key })
    : lead === 'friend' && friend ? () => setCard({ kind: 'friend', key: friend.relation.pubkey })
    : () => onOpenInbox()
  const expand = { duration: reduce ? 0 : 0.26, ease: [0.2, 0, 0, 1] as const }
  const fold = { duration: reduce ? 0 : 0.15, ease: [0.4, 0, 1, 1] as const }

  const closeCard = () => {
    setNow(Date.now())
    setCard(null)
  }
  const then = (action: () => void) => () => {
    closeCard()
    action()
  }
  // One action at a time; a failure is shown by whoever ran it and leaves the card open to try again.
  const guarded = (run: () => Promise<void>) => async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await run()
      closeCard()
    } catch {
      // the error is shown by the receiver
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const review = cardTokens?.latest.review
  const mintKnown = !!review && mints.some((m) => isSameMintUrl(m, review.token.mintUrl))
  const senderNpub = review?.senderPubkey ? shortNpub(crypto.encodeNpub(review.senderPubkey)) : ''
  const others = total - 1

  return (
    <div className="relative">
      {status}
      <div
        className={`${cardOpen ? 'relative z-50 ' : ''}flex items-center ${lead ? `rounded-full border ${lead === 'done' ? 'border-accent-success' : 'border-white/60'} bg-background-elevated/70 pr-0.5 backdrop-blur-xl backdrop-saturate-150` : ''}`}
        style={lead ? { boxShadow: PILL_SHADOW } : undefined}
      >
        <AnimatePresence>
          {lead && (
            <motion.div
              key={`${lead}:${phrase}`}
              // Reduced motion only fades: the width stays put.
              initial={reduce ? { opacity: 0 } : { opacity: 0, width: 0 }}
              animate={reduce ? { opacity: 1, transition: expand } : { opacity: 1, width: 'auto', transition: expand }}
              exit={reduce ? { opacity: 0, transition: fold } : { opacity: 0, width: 0, transition: fold }}
              className="overflow-hidden"
            >
              <button
                type="button"
                onClick={open}
                className="relative flex h-9 items-center gap-1.5 whitespace-nowrap pl-2.5 pr-2 text-label font-medium text-foreground before:absolute before:inset-x-0 before:-inset-y-1 before:content-['']"
              >
                <Icon className={`h-4 w-4 shrink-0 ${lead === 'done' ? 'text-accent-success' : 'text-brand'}`} aria-hidden />
                {phrase}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        {tail}
      </div>
      {cardRequest && (
        <HomeChipCard
          open
          icon={<ArrowDownLeft className="h-5 w-5" />}
          title={phrase}
          subtitle={[cardRequest.request.description, t('inbox.request.left', { time: durationLabel(cardRequest.request.expiresAt - now, i18n.language) })].filter(Boolean).join(' · ')}
          moreLabel={others > 0 ? t('inbox.chip.moreInbox', { count: others }) : undefined}
          onMore={then(() => onOpenInbox())}
          primaryLabel={t('inbox.request.pay')}
          // An ended request cannot be paid; its text still opens the sheet, which says so.
          primaryDisabled={cardRequest.request.expiresAt <= now}
          onPrimary={then(() => onPayRequest(cardRequest.request))}
          secondaryLabel={t('inbox.chip.remove')}
          onSecondary={guarded(() => onDeleteRequest(cardRequest.request))}
          busy={busy}
          onDetails={then(() => onOpenRequest(cardRequest.request))}
          onClose={closeCard}
        />
      )}
      {review && (
        <HomeChipCard
          open
          icon={<ArrowDownLeft className="h-5 w-5" />}
          title={phrase}
          subtitle={[senderNpub, review.token.memo].filter(Boolean).join(' · ') || undefined}
          moreLabel={tokens.length > 1 ? t('inbox.chip.tokensMore', { count: tokens.length }) : undefined}
          onMore={then(() => onOpenInbox('token'))}
          primaryLabel={t('inbox.chip.receive')}
          busy={busy}
          // A mint not used yet is asked about first, in the token sheet.
          onPrimary={mintKnown ? guarded(() => onReceiveToken(review)) : then(() => onOpenToken(review))}
          secondaryLabel={t('inbox.chip.later')}
          onSecondary={closeCard}
          onDetails={then(() => onOpenToken(review))}
          onClose={closeCard}
        />
      )}
      {cardFriend && <FriendCard pubkey={cardFriend.relation.pubkey} title={phrase} onClose={closeCard} />}
    </div>
  )
}

/** The friend request's card: accept or decline, the same as the inbox row; the hook lives here so it only runs while the card is open. */
function FriendCard({ pubkey, title, onClose }: { pubkey: string; title: string; onClose: () => void }) {
  const { t } = useTranslation()
  const { answer, locked } = useAnswerFriendRequest()
  const act = (action: 'accept' | 'decline') => () => {
    // A failed answer says so in a toast and leaves the card open to try again.
    void answer(pubkey, action).then((ok) => { if (ok) onClose() })
  }
  const isLocked = locked(pubkey)
  return (
    <HomeChipCard
      open
      icon={<UserPlus className="h-5 w-5" />}
      title={title}
      primaryLabel={t('inbox.accept')}
      onPrimary={act('accept')}
      secondaryLabel={t('inbox.decline')}
      onSecondary={act('decline')}
      busy={isLocked}
      onDetails={() => {}}
      onClose={onClose}
    />
  )
}
