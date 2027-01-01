import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { PAYMENT_REQUEST } from '@/core/constants'
import { PAYMENT_REQUEST_LIMITS } from '@/core/domain/friend-payment-request'
import { useMintMetadata } from '@/ui/hooks/use-mint-metadata'
import { useRequestPayment } from '@/ui/hooks/use-request-payment'
import { tintButton } from './contact-styles'
import { ContactSheetHeader } from './ContactSheetHeader'
import type { RelationSheetTarget } from './RelationSheets'

const DAYS = Math.round(PAYMENT_REQUEST.TTL_MS / (24 * 60 * 60 * 1000))
const rowClass = 'flex min-h-12 items-center justify-between gap-3 rounded-card bg-background px-3 focus-within:ring-1 focus-within:ring-brand'

export interface RequestPaymentSheetProps {
  target: RelationSheetTarget | null
  /** The wallet's mints: the first is the default, a choice is shown only when there is more than one. */
  mints: string[]
  /** The request went out: the owner closes the sheet and says so. */
  onSent: (name: string) => void
  onClose: () => void
}

/** F9 (design 16): ask a friend to pay me an amount, with an optional memo. */
export function RequestPaymentSheet({ target, mints, onSent, onClose }: RequestPaymentSheetProps) {
  const { t } = useTranslation()
  return (
    <BottomSheet isOpen={!!target} onClose={onClose} ariaLabelledBy="request-payment-title" portal closeWhenCovered>
      {target && <Body key={target.pubkey} target={target} mints={mints} onSent={onSent} onClose={onClose} title={t('contacts.request.title', { name: target.name })} />}
    </BottomSheet>
  )
}

function Body({ target, mints, title, onSent, onClose }: Omit<RequestPaymentSheetProps, 'target'> & { target: RelationSheetTarget; title: string }) {
  const { t } = useTranslation()
  const { request, busy } = useRequestPayment()
  const [amount, setAmount] = useState('')
  const [memo, setMemo] = useState('')
  const [mintUrl, setMintUrl] = useState(mints[0] ?? '')
  const [error, setError] = useState('')
  const { getDisplayName } = useMintMetadata(mints)
  const sats = Number(amount)
  const ready = Number.isSafeInteger(sats) && sats > 0 && !!mintUrl

  const submit = async () => {
    if (!ready || busy) return
    setError('')
    const outcome = await request(target.pubkey, { amount: sats, mintUrl, description: memo.trim() || undefined })
    if (outcome.ok) onSent(target.name)
    else if (outcome.message) setError(outcome.message)
  }

  return (
    <>
      <ContactSheetHeader id="request-payment-title" title={title} onClose={onClose} />
      <div className="px-5 pb-6 space-y-3">
        <label className={rowClass}>
          <span className="text-caption text-foreground-muted">{t('contacts.request.amount')}</span>
          <span className="flex items-center gap-1 text-subtitle font-semibold text-foreground">
            ₿
            <input
              type="text"
              inputMode="numeric"
              autoFocus
              value={amount}
              onChange={(e) => { setAmount(e.target.value.replace(/\D/g, '').slice(0, 9)); setError('') }}
              placeholder="0"
              aria-label={t('contacts.request.amount')}
              className="w-32 bg-transparent text-right focus:outline-none placeholder:text-foreground-muted"
            />
          </span>
        </label>
        <label className={rowClass}>
          <span className="text-caption text-foreground-muted">{t('contacts.request.memo')}</span>
          <input
            type="text"
            value={memo}
            maxLength={PAYMENT_REQUEST_LIMITS.description}
            onChange={(e) => setMemo(e.target.value)}
            placeholder={t('contacts.request.memoPlaceholder')}
            aria-label={t('contacts.request.memo')}
            className="min-w-0 flex-1 bg-transparent text-right text-body text-foreground focus:outline-none placeholder:text-foreground-muted"
          />
        </label>
        {mints.length > 1 ? (
          <div role="radiogroup" aria-label={t('contacts.request.mint')} className="flex flex-wrap gap-2">
            {mints.map((url) => (
              <button
                key={url}
                type="button"
                role="radio"
                aria-checked={url === mintUrl}
                onClick={() => setMintUrl(url)}
                className="flex h-11 items-center"
              >
                <span className={`flex h-8 items-center rounded-full px-3 text-caption font-medium ${url === mintUrl ? 'bg-foreground text-background' : 'bg-foreground/[0.06] text-foreground-muted'}`}>
                  {getDisplayName(url)}
                </span>
              </button>
            ))}
          </div>
        ) : (
          mintUrl && <p className="text-caption text-foreground-muted">{t('contacts.request.mintLine', { mint: getDisplayName(mintUrl) })}</p>
        )}
        {error && <p role="alert" className="text-caption text-accent-danger">{error}</p>}
        <p className="text-caption text-foreground-muted">{t('contacts.request.note', { days: DAYS, name: target.name })}</p>
        <div className="flex gap-2">
          <Button variant="secondary" size="lg" disabled={busy} onClick={onClose} className={`flex-1 ${tintButton}`}>{t('common.cancel')}</Button>
          <Button variant="brand" size="lg" loading={busy} disabled={!ready} onClick={() => void submit()} className="flex-1">
            {t('contacts.request.submit')}
          </Button>
        </div>
      </div>
    </>
  )
}
