import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { shortNpub } from '@/utils/contact-relation'
import { tintButton } from './contact-styles'
import { ContactSheetHeader } from './ContactSheetHeader'

export interface RelationSheetTarget {
  pubkey: string
  name: string
  npub: string
}

function Person({ name, npub, aside }: { name: string; npub: string; aside?: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-body font-semibold text-foreground">
        {name.trim().charAt(0).toUpperCase()}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-body font-semibold text-foreground truncate">{name}</p>
        <p className="text-caption text-foreground-muted truncate">{shortNpub(npub)}</p>
      </div>
      {aside && <p className="shrink-0 text-caption text-foreground-muted">{aside}</p>}
    </div>
  )
}

/** F4: asks once before a friend request goes out. */
export function FriendRequestSheet({ target, busy, onConfirm, onClose }: {
  target: RelationSheetTarget | null
  busy: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  return (
    <BottomSheet isOpen={!!target} onClose={onClose} ariaLabelledBy="friend-request-title" portal closeWhenCovered>
      {target && (
        <>
        <ContactSheetHeader id="friend-request-title" title={t('contacts.relation.confirmTitle')} onClose={onClose} />
        <div className="px-5 pb-6 space-y-4">
          <Person name={target.name} npub={target.npub} />
          <p className="text-body font-semibold text-foreground">{t('contacts.relation.confirmQuestion', { name: target.name })}</p>
          <p className="text-caption text-foreground-muted">{t('contacts.relation.confirmBody', { name: target.name })}</p>
          <div className="flex gap-2">
            <Button variant="secondary" size="lg" onClick={onClose} className={`flex-1 ${tintButton}`}>{t('common.cancel')}</Button>
            <Button variant="brand" size="lg" loading={busy} onClick={onConfirm} className="flex-1 shadow-foreground/10">
              {t('contacts.relation.send')}
            </Button>
          </div>
        </div>
        </>
      )}
    </BottomSheet>
  )
}

/** T1b: the answer to a request someone sent me. */
export function IncomingRequestSheet({ target, until, busy, onAccept, onDecline, onClose }: {
  target: RelationSheetTarget | null
  /** ms the request ends. */
  until: number
  busy: boolean
  onAccept: () => void
  onDecline: () => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const when = new Intl.DateTimeFormat(i18n.language, {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(until)
  return (
    <BottomSheet
      isOpen={!!target}
      onClose={onClose}
      title={target ? t('contacts.relation.incomingTitle', { name: target.name }) : undefined}
      portal
      closeWhenCovered
    >
      {target && (
        <div className="px-5 pb-6 space-y-4">
          <Person name={target.name} npub={target.npub} aside={t('contacts.relation.until', { when })} />
          <p className="text-caption text-foreground-muted">{t('contacts.relation.incomingBody', { name: target.name })}</p>
          <div className="flex gap-2">
            <Button variant="secondary" size="lg" disabled={busy} onClick={onDecline} className={`flex-1 ${tintButton}`}>
              {t('contacts.relation.decline')}
            </Button>
            <Button variant="brand" size="lg" loading={busy} onClick={onAccept} className="flex-1">
              {t('contacts.relation.add')}
            </Button>
          </div>
        </div>
      )}
    </BottomSheet>
  )
}

/** V3 / T3: unblock a person; `cancelLabel` is 취소 or 닫기. */
export function UnblockSheet({ target, title, body, cancelLabel, busy, onConfirm, onClose }: {
  target: RelationSheetTarget | null
  title: string
  body: string
  cancelLabel: string
  busy: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  return (
    <BottomSheet isOpen={!!target} onClose={onClose} title={title} portal closeWhenCovered>
      {target && (
        <div className="px-5 pb-6 space-y-4">
          <p className="text-caption text-foreground-muted">{body}</p>
          <div className="space-y-2">
            <Button variant="brand" size="lg" loading={busy} onClick={onConfirm} className="w-full">
              {t('contacts.relation.unblock')}
            </Button>
            <Button variant="secondary" size="lg" disabled={busy} onClick={onClose} className={`w-full ${tintButton}`}>{cancelLabel}</Button>
          </div>
        </div>
      )}
    </BottomSheet>
  )
}
