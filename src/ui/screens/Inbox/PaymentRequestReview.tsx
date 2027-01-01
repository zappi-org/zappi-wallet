import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { ContactSheetHeader } from '@/ui/screens/Contacts/ContactSheetHeader'
import { tintButton } from '@/ui/screens/Contacts/contact-styles'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { useMintMetadata } from '@/ui/hooks/use-mint-metadata'
import { usePersonName } from '@/ui/hooks/use-person-name'
import { useFormatSats } from '@/utils/format'
import { durationLabel } from '@/utils/relative-time'
import type { IncomingPaymentRequest } from '@/core/domain/friend-payment-request'

export interface PaymentRequestReviewProps {
  request: IncomingPaymentRequest | null
  /** Pay it: the app opens the ordinary send flow on the request. */
  onPay: (request: IncomingPaymentRequest) => void
  /** The sheet is done (closed, or the request was declined): the app goes back to the inbox. */
  onClose: () => void
}

/** C2 (design 06): a friend's request to pay, with the way to decline or pay it. */
export function PaymentRequestReview({ request, onPay, onClose }: PaymentRequestReviewProps) {
  return (
    <BottomSheet isOpen={!!request} onClose={onClose} ariaLabelledBy="payment-request-title" portal closeWhenCovered>
      {request && <Body key={request.id} request={request} onPay={onPay} onClose={onClose} />}
    </BottomSheet>
  )
}

function Body({ request, onPay, onClose }: { request: IncomingPaymentRequest; onPay: PaymentRequestReviewProps['onPay']; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const { friendPaymentRequest } = useServiceRegistry()
  const addToast = useAppStore((s) => s.addToast)
  const formatSats = useFormatSats()
  const { whoIs } = usePersonName()
  const { getDisplayName } = useMintMetadata(request.mints)
  const [busy, setBusy] = useState(false)
  const declining = useRef(false)
  // Read once when the sheet opens: a request that runs out while it is open is caught by the send flow.
  const [openedAt] = useState(() => Date.now())
  const left = request.expiresAt - openedAt
  const expired = left <= 0

  const decline = async () => {
    if (declining.current) return
    declining.current = true
    setBusy(true)
    try {
      // false: it was not waiting any more (paid or ended elsewhere); the inbox shows where it went.
      if (!(await friendPaymentRequest.decline(request.id))) addToast({ type: 'info', message: t('inbox.request.gone'), duration: 3000 })
      onClose()
    } catch {
      addToast({ type: 'error', message: t('inbox.request.declineFailed'), duration: 3000 })
    } finally {
      declining.current = false
      setBusy(false)
    }
  }

  const mint = request.mints[0]
  return (
    <>
      <ContactSheetHeader id="payment-request-title" title={t('inbox.request.title')} onClose={busy ? () => {} : onClose} />
      <div className="px-5 pb-6 space-y-4">
        <div className="space-y-1 text-center">
          <p className="text-body text-foreground-muted">{t('inbox.request.ask', { name: whoIs(request.from) })}</p>
          <p className="text-display font-semibold text-foreground">{formatSats(request.amount)}</p>
          {request.description && <p className="text-body text-foreground">“{request.description}”</p>}
        </div>
        <p className={`rounded-card px-3 py-2 text-center text-caption ${expired ? 'bg-accent-danger/10 text-accent-danger' : 'bg-brand-50 text-brand-700'}`}>
          {expired ? t('inbox.request.expiredNote') : t('inbox.request.expiresIn', { time: durationLabel(left, i18n.language) })}
        </p>
        {mint && (
          <div className="flex items-center justify-between gap-3 text-caption">
            <span className="text-foreground-muted">{t('inbox.request.mint')}</span>
            <span className="truncate text-foreground">{getDisplayName(mint)}</span>
          </div>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" size="lg" loading={busy} onClick={() => void decline()} className={`flex-1 ${tintButton}`}>{t('inbox.request.decline')}</Button>
          <Button variant="brand" size="lg" disabled={expired || busy} onClick={() => onPay(request)} className="flex-1">{t('inbox.request.pay')}</Button>
        </div>
      </div>
    </>
  )
}
