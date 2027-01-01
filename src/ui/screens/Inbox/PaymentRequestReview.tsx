import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { useMintMetadata } from '@/ui/hooks/use-mint-metadata'
import { usePersonName } from '@/ui/hooks/use-person-name'
import { useWallet } from '@/ui/hooks/use-wallet'
import { useAppStore } from '@/store'
import { tintButton } from '@/ui/screens/Contacts/contact-styles'
import { spendableByMint } from '@/store/selectors'
import { shortNpub } from '@/utils/contact-relation'
import { useFormatFiat, useFormatSats } from '@/utils/format'
import type { IncomingPaymentRequest } from '@/core/domain/friend-payment-request'

export interface PaymentRequestReviewProps {
  request: IncomingPaymentRequest | null
  /** Pay it: the app opens the ordinary send flow on the request. */
  onPay: (request: IncomingPaymentRequest) => void
  /** The sheet is done (closed or cancelled): the app goes back to the inbox. */
  onClose: () => void
}

/**
 * C2 (design 26, Y1–Y3): a friend's request to pay. Six things on screen — title, amount, memo,
 * mint, balance, actions. The left button only closes: the request stays in the inbox.
 * The balance is the whole wallet's: a mint the request does not name can still pay it
 * (Lightning into the requested mint), so only an empty wallet blocks.
 */
export function PaymentRequestReview({ request, onPay, onClose }: PaymentRequestReviewProps) {
  return (
    <BottomSheet isOpen={!!request} onClose={onClose} ariaLabelledBy="payment-request-title" portal closeWhenCovered>
      {request && <Body key={request.id} request={request} onPay={onPay} onClose={onClose} />}
    </BottomSheet>
  )
}

function Body({ request, onPay, onClose }: { request: IncomingPaymentRequest; onPay: PaymentRequestReviewProps['onPay']; onClose: () => void }) {
  const { t } = useTranslation()
  const { crypto } = useServiceRegistry()
  const formatSats = useFormatSats()
  const formatFiat = useFormatFiat()
  const { known } = usePersonName()
  const { getDisplayName } = useMintMetadata(request.mints)
  const { balance } = useWallet()
  const swapOutInFlight = useAppStore((s) => s.swapOutInFlightByMint ?? {})
  const have = useMemo(
    () => Object.values(spendableByMint(balance.byMint, swapOutInFlight)).reduce((sum, n) => sum + n, 0),
    [balance.byMint, swapOutInFlight],
  )
  // Read once when the sheet opens: a request that runs out while it is open is caught by the send flow.
  const [openedAt] = useState(() => Date.now())
  const expired = request.expiresAt <= openedAt

  // A contact saved from a bare key is named after that key: it says nothing, so it counts as unnamed.
  const saved = known(request.from)
  const name = saved && !saved.startsWith('npub1') ? saved : undefined
  const missing = Math.max(0, request.amount - have)
  const fiat = formatFiat(request.amount)
  const mint = request.mints[0]

  return (
    <div className="px-5 pb-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="payment-request-title" className="truncate text-subtitle font-semibold text-foreground">
            {name ? t('inbox.request.titleOf', { name }) : t('inbox.request.titleUnnamed')}
          </h3>
          {!name && <p className="truncate text-caption text-foreground-muted">{shortNpub(crypto.encodeNpub(request.from))}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] before:absolute before:-inset-1.5 before:content-['']"
        >
          <X className="h-4 w-4" strokeWidth={1.5} absoluteStrokeWidth />
        </button>
      </div>

      <div className="space-y-1 py-2 text-center">
        <p className="text-display font-semibold text-foreground">{formatSats(request.amount)}</p>
        {fiat && <p className="text-body text-foreground-muted">{fiat}</p>}
      </div>

      {request.description && <p className="text-center text-body text-foreground-muted">“{request.description}”</p>}

      <div className="space-y-2.5 rounded-card bg-background px-4 py-3">
        {mint && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-caption text-foreground-muted">{t('inbox.request.mint')}</span>
            <span className="truncate text-body font-medium text-foreground">{getDisplayName(mint)}</span>
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <span className="text-caption text-foreground-muted">{t('inbox.request.balance')}</span>
          <span className={`text-body font-medium ${missing > 0 ? 'text-accent-danger' : 'text-foreground'}`}>{formatSats(have)}</span>
        </div>
        {missing > 0 && <p className="text-caption text-accent-danger">{t('inbox.request.short', { amount: formatSats(missing) })}</p>}
      </div>

      <div className="flex gap-2">
        <Button variant="secondary" size="lg" onClick={onClose} className={`flex-1 ${tintButton}`}>{t('common.cancel')}</Button>
        <Button variant="brand" size="lg" disabled={expired || missing > 0} onClick={() => onPay(request)} className="flex-1">{t('inbox.request.pay')}</Button>
      </div>
    </div>
  )
}
