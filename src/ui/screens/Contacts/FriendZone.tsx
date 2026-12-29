import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Ban, Send, UserPlus, UserRoundPlus, X } from 'lucide-react'
import { Button } from '@/ui/components/common/Button'
import type { RelationState } from '@/core/domain/relation'
import { tintButton } from './contact-styles'

/** What the friend zone of the edit sheet needs; the actions happen at once, not on save. */
export interface FriendSection {
  state: RelationState
  canRequest: boolean
  /** When an outgoing request lapses, in ms. */
  expiresAt?: number
  onRequest: () => void
  /** Opens the review sheet of a received request. */
  onReview: () => void
  onAct: (action: 'cancel' | 'unfriend' | 'block' | 'unblock') => void
}

const icon = { className: 'h-4 w-4 shrink-0 text-foreground-muted', strokeWidth: 1.5, absoluteStrokeWidth: true, 'aria-hidden': true } as const
const actionIcon = { className: 'h-3.5 w-3.5', strokeWidth: 1.5, absoluteStrokeWidth: true } as const

/**
 * One zone, one shape: icon · title · state text · one action. State is told by icon and words, not by chips or colored borders.
 * Nothing shows for a friend (the name line carries it) or for a contact that cannot be a friend.
 */
const DAY_MS = 24 * 3_600_000

export function FriendZone({ friend, name }: { friend: FriendSection; name: string }) {
  const { t } = useTranslation()
  // Taken once when the sheet opens; the minutes left do not tick.
  const [now] = useState(Date.now)
  const { state } = friend
  if (state === 'friend' || (state === 'none' && !friend.canRequest)) return null

  const left = Math.max(0, (friend.expiresAt ?? now) - now)
  // Hours within a day, days beyond it. Days round up, so a request just sent reads 7 days, not 6.
  const timeLeft = left >= DAY_MS
    ? t('contacts.relation.sentLeftDays', { n: Math.ceil(left / DAY_MS) })
    : left >= 3_600_000
      ? t('contacts.relation.sentLeftHours', { n: Math.floor(left / 3_600_000) })
      : t('contacts.relation.sentLeftMinutes', { n: Math.max(1, Math.ceil(left / 60_000)) })

  const zone = {
    none: {
      icon: <UserPlus {...icon} />, title: t('contacts.relation.friend'), sub: t('contacts.relation.notFriend'),
      action: <Button variant="brand" size="sm" onClick={friend.onRequest} className="rounded-full shadow-none" icon={<UserPlus {...actionIcon} />}>{t('contacts.relation.add')}</Button>,
    },
    outgoing: {
      icon: <Send {...icon} />, title: t('contacts.relation.sentTitle'), sub: friend.expiresAt ? timeLeft : '',
      action: <Button variant="secondary" size="sm" onClick={() => friend.onAct('cancel')} className={`rounded-full ${tintButton}`} icon={<X {...actionIcon} />}>{t('contacts.relation.cancelRequest')}</Button>,
    },
    incoming: {
      icon: <UserRoundPlus {...icon} />, title: t('contacts.relation.receivedTitle'), sub: t('contacts.relation.receivedFrom', { name }),
      action: <Button variant="brand" size="sm" onClick={friend.onReview} className="rounded-full shadow-none" icon={<UserPlus {...actionIcon} />}>{t('contacts.relation.review')}</Button>,
    },
    blocked: {
      icon: <Ban {...icon} />, title: t('contacts.relation.blockedTitle'), sub: t('contacts.relation.blockedSub'),
      action: <Button variant="secondary" size="sm" onClick={() => friend.onAct('unblock')} className={`rounded-full ${tintButton}`}>{t('contacts.relation.unblock')}</Button>,
    },
  }[state]

  return (
    <div className="flex items-center gap-3 rounded-card bg-background px-3 py-2.5">
      {zone.icon}
      <div className="min-w-0 flex-1">
        <p className="text-caption font-bold text-foreground">{zone.title}</p>
        {zone.sub && <p className="text-overline text-foreground-muted">{zone.sub}</p>}
      </div>
      {zone.action}
    </div>
  )
}
