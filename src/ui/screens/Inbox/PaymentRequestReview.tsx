import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { OverflowMenu } from '@/ui/components/common/OverflowMenu'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { useMintMetadata } from '@/ui/hooks/use-mint-metadata'
import { usePersonName } from '@/ui/hooks/use-person-name'
import { useWallet } from '@/ui/hooks/use-wallet'
import { useAppStore } from '@/store'
import { tintButton } from '@/ui/screens/Contacts/contact-styles'
import { shortNpub } from '@/utils/contact-relation'
import { useFormatFiat, useFormatSats } from '@/utils/format'
import type { IncomingPaymentRequest } from '@/core/domain/friend-payment-request'

export interface PaymentRequestReviewProps {
  request: IncomingPaymentRequest | null
  /** Pay it: the app opens the ordinary send flow on the request. */
  onPay: (request: IncomingPaymentRequest) => void
  /** The sheet is done (closed or cancelled): the app goes back to the inbox. */
  onClose: () => void
  /** I deleted it from the ⋯ menu: the app goes back to the inbox and offers to take it back. */
  onRemoved: (request: IncomingPaymentRequest) => void
}

/**
 * C2 (design 26, Y1–Y3): a friend's request to pay. Six things on screen — title, amount, memo,
 * mint, balance, actions. The left button only closes: the request stays in the inbox.
 * The balance is the whole wallet's: a mint the request does not name can still pay it
 * (Lightning into the requested mint), so only an empty wallet blocks.
 */
export function PaymentRequestReview({ request, onPay, onClose, onRemoved }: PaymentRequestReviewProps) {
  // While a delete or a hand-off to the send flow is under way nothing else can be pressed: a delete and a payment must not race.
  const [busy, setBusy] = useState(false)
  if (!request && busy) setBusy(false) // a hand-off closed the sheet: the next request starts free
  // Opened over the inbox sheet (z-70), so its backdrop has to sit above that sheet to dim it.
  return (
    <BottomSheet isOpen={!!request} onClose={busy ? () => {} : onClose} ariaLabelledBy="payment-request-title" portal closeWhenCovered backdropZClass="z-[80]" sheetZClass="z-[90]">
      {request && <Body key={request.id} request={request} onPay={onPay} onClose={onClose} onRemoved={onRemoved} busy={busy} setBusy={setBusy} />}
    </BottomSheet>
  )
}

function Body({ request, onPay, onClose, onRemoved, busy, setBusy }: { request: IncomingPaymentRequest; onPay: PaymentRequestReviewProps['onPay']; onClose: () => void; onRemoved: PaymentRequestReviewProps['onRemoved']; busy: boolean; setBusy: (busy: boolean) => void }) {
  const { t } = useTranslation()
  const { crypto, friendPaymentRequest } = useServiceRegistry()
  const addToast = useAppStore((s) => s.addToast)
  const formatSats = useFormatSats()
  const formatFiat = useFormatFiat()
  const { known } = usePersonName()
  const { getDisplayName } = useMintMetadata(request.mints)
  // The whole wallet's spendable balance; until it has been read it is not 0, so nothing is judged yet.
  const { totalBalance: have, isLoadingBalance } = useWallet()
  // Read once when the sheet opens: a request that runs out while it is open is caught by the send flow.
  const [openedAt] = useState(() => Date.now())
  const expired = request.expiresAt <= openedAt

  // A contact saved from a bare key is named after that key: it says nothing, so it counts as unnamed.
  const saved = known(request.from)
  const name = saved && !saved.startsWith('npub1') ? saved : undefined
  const missing = isLoadingBalance ? 0 : Math.max(0, request.amount - have)
  const fiat = formatFiat(request.amount)
  const mint = request.mints[0]
  const removing = useRef(false)

  const remove = async () => {
    if (removing.current) return
    removing.current = true
    setBusy(true)
    try {
      // false: it was not waiting any more (paid or ended elsewhere); the inbox shows where it went.
      if (await friendPaymentRequest.decline(request.id)) onRemoved(request)
      else {
        addToast({ type: 'info', message: t('inbox.request.gone'), duration: 3000 })
        onClose()
      }
    } catch {
      addToast({ type: 'error', message: t('inbox.request.deleteFailed'), duration: 3000 })
    } finally {
      removing.current = false
      setBusy(false)
    }
  }

  return (
    <div className="px-5 pb-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="payment-request-title" className="truncate text-subtitle font-semibold text-foreground">
            {name ? t('inbox.request.titleOf', { name }) : t('inbox.request.titleUnnamed')}
          </h3>
          {!name && <p className="truncate text-caption text-foreground-muted">{shortNpub(crypto.encodeNpub(request.from))}</p>}
        </div>
        <OverflowMenu
          label={t('contacts.relation.moreActions')}
          items={busy ? [] : [{ label: t('inbox.request.delete'), icon: <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} absoluteStrokeWidth />, onSelect: () => void remove(), danger: true }]}
        />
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
          <span className={`text-body font-medium ${missing > 0 ? 'text-accent-danger' : 'text-foreground'}`}>{isLoadingBalance ? '…' : formatSats(have)}</span>
        </div>
        {missing > 0 && <p className="text-caption text-accent-danger">{t('inbox.request.short', { amount: formatSats(missing) })}</p>}
      </div>

      <div className="flex gap-2">
        <Button variant="secondary" size="lg" disabled={busy} onClick={onClose} className={`flex-1 ${tintButton}`}>{t('common.cancel')}</Button>
        <Button variant="brand" size="lg" disabled={busy || expired || isLoadingBalance || missing > 0} onClick={() => { setBusy(true); onPay(request) }} className="flex-1">{t('inbox.request.pay')}</Button>
      </div>
    </div>
  )
}
