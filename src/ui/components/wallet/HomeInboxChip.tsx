import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowDownLeft, UserPlus } from 'lucide-react'
import { InboxButton } from '@/ui/components/common/InboxButton'
import { PILL_SHADOW, SwapOutStatusPill, type SwapOutStatusPillProps } from '@/ui/components/wallet/SwapOutStatusPill'
import { useInbox } from '@/ui/hooks/use-inbox'
import { usePersonName } from '@/ui/hooks/use-person-name'
import { useFormatSats } from '@/utils/format'
import type { IncomingPaymentRequest } from '@/core/domain/friend-payment-request'
import type { PendingIncomingReview } from '@/core/types'
import { toNumber } from '@/core/domain/amount'

/** A request or a friend request stays in words this long after it arrives, then it is only the icon's dot. */
export const PHRASE_MS = 8000

export interface HomeInboxChipProps {
  /** The swap the chip already shows, with its handlers; the swap's own rules (one at a time, a finished one until confirmed) stay with it. */
  swap: SwapOutStatusPillProps | null
  onOpenInbox: () => void
  onOpenRequest: (request: IncomingPaymentRequest) => void
  /** A token's phrase was tapped: the token sheet opens on it. */
  onOpenToken: (review: PendingIncomingReview) => void
}

/**
 * The home header's one chip (design 07, I1–I3; 09): a phrase zone on the left when something waits, a thin
 * divider, and the inbox icon zone. With several alerts only the most urgent is in words (a request that
 * ends soonest, then the swap, then a friend request, then tokens) and a number counts them all; the number opens the inbox.
 */
export function HomeInboxChip({ swap, onOpenInbox, onOpenRequest, onOpenToken }: HomeInboxChipProps) {
  const { t } = useTranslation()
  const formatSats = useFormatSats()
  const reduce = useReducedMotion()
  const { active } = useInbox(false)
  const { known } = usePersonName()

  const requests = useMemo(() => active.flatMap((i) => (i.kind === 'request' ? [i] : [])), [active])
  const friends = useMemo(() => active.flatMap((i) => (i.kind === 'friend' ? [i] : [])), [active])
  // Tokens waiting for an answer (a kept one is not), grouped by who sent them: "7 tokens" from one person is one phrase.
  const tokens = useMemo(() => active.flatMap((i) => (i.kind === 'token' && !i.review.held ? [i] : [])), [active])
  const tokenGroups = useMemo(() => {
    const groups = new Map<string, typeof tokens>()
    for (const token of tokens) groups.set(token.review.senderPubkey ?? '', [...(groups.get(token.review.senderPubkey ?? '') ?? []), token])
    return [...groups.values()].map((items) => ({ items, latest: items.reduce((a, b) => (b.at > a.at ? b : a)) }))
  }, [tokens])

  // Words fold away PHRASE_MS after arrival: the clock wakes up exactly when the next one is due.
  const deadlines = [...requests, ...friends, ...tokens].map((i) => i.at + PHRASE_MS)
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
  const fresh = (at: number) => now - at < PHRASE_MS

  const request = requests.filter((r) => fresh(r.at)).sort((a, b) => a.request.expiresAt - b.request.expiresAt)[0]
  const friend = friends.find((f) => fresh(f.at))
  const tokenGroup = tokenGroups.filter((g) => fresh(g.latest.at)).sort((a, b) => b.latest.at - a.latest.at)[0]
  const lead = request ? 'request' : swap ? 'swap' : friend ? 'friend' : tokenGroup ? 'token' : null
  const total = requests.length + friends.length + tokens.length + (swap ? 1 : 0)

  // A contact saved from a bare key is named after that key: it says nothing, so it counts as unnamed.
  const nameOf = (pubkey: string) => {
    const saved = known(pubkey)
    return saved && !saved.startsWith('npub1') ? saved : t('inbox.chip.unnamed')
  }

  // Someone not in the address book (or saved only as their bare key) is "sender unknown".
  const senderOf = (pubkey?: string) => {
    const saved = pubkey ? known(pubkey) : undefined
    return saved && !saved.startsWith('npub1') ? saved : t('inbox.chip.senderUnknown')
  }

  const tail = (
    <>
      {lead && total > 1 && (
        <button
          type="button"
          onClick={onOpenInbox}
          aria-label={t('inbox.chip.all', { count: total })}
          className="relative mr-1.5 flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand px-1.5 text-overline font-semibold text-white before:absolute before:-inset-2.5 before:content-['']"
        >
          {total}
        </button>
      )}
      {lead && <span aria-hidden className="mr-0.5 h-4 w-px shrink-0 bg-foreground/10" />}
      <InboxButton onClick={onOpenInbox} compact dot={lead ? false : undefined} />
    </>
  )

  const phrase =
    lead === 'request' && request
      ? t('inbox.chip.request', { name: nameOf(request.request.from), amount: formatSats(request.request.amount) })
      : lead === 'friend' && friend
        ? t('inbox.chip.friend', { name: nameOf(friend.relation.pubkey) })
        : lead === 'token' && tokenGroup
          ? tokenGroup.items.length > 1
            ? t('inbox.chip.tokens', { who: senderOf(tokenGroup.latest.review.senderPubkey), count: tokenGroup.items.length })
            : t('inbox.chip.token', { who: senderOf(tokenGroup.latest.review.senderPubkey), amount: formatSats(toNumber(tokenGroup.latest.review.token.amount)) })
          : ''

  const status = <span role="status" className="sr-only">{phrase}</span>

  if (lead === 'swap' && swap) {
    return <>{status}<SwapOutStatusPill {...swap} tail={tail} /></>
  }

  const Icon = lead === 'friend' ? UserPlus : ArrowDownLeft
  const open =
    lead === 'request' && request ? () => onOpenRequest(request.request)
    : lead === 'token' && tokenGroup ? () => onOpenToken(tokenGroup.latest.review)
    : onOpenInbox
  const expand = { duration: reduce ? 0 : 0.2, ease: [0.2, 0, 0, 1] as const }
  const fold = { duration: reduce ? 0 : 0.15, ease: [0.4, 0, 1, 1] as const }

  return (
    <>
      {status}
      <div
        className={lead ? 'flex items-center rounded-full border border-white/60 bg-background-elevated/70 pr-0.5 backdrop-blur-xl backdrop-saturate-150' : 'flex items-center'}
        style={lead ? { boxShadow: PILL_SHADOW } : undefined}
      >
        <AnimatePresence initial={false}>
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
                <Icon className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                {phrase}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        {tail}
      </div>
    </>
  )
}
