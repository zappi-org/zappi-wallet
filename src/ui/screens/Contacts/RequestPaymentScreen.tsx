import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { PAYMENT_REQUEST } from '@/core/constants'
import { useEscapeDismiss } from '@/ui/hooks/use-escape-dismiss'
import { useFocusTrap } from '@/ui/hooks/use-focus-trap'
import { useMintMetadata } from '@/ui/hooks/use-mint-metadata'
import { useRequestPayment } from '@/ui/hooks/use-request-payment'
import { MintSelectBottomSheet } from '@/ui/components/payment/MintSelectBottomSheet'
import { ReceiveAmountStep } from '@/ui/screens/Receive/steps/ReceiveAmountStep'
import type { RelationSheetTarget } from './RelationSheets'

const DAYS = Math.round(PAYMENT_REQUEST.TTL_MS / (24 * 60 * 60 * 1000))

export interface RequestPaymentScreenProps {
  target: RelationSheetTarget | null
  /** The wallet's mints: the first is the default. */
  mints: string[]
  /** The request went out: the owner closes the screen and says so. */
  onSent: (name: string) => void
  onClose: () => void
}

/** F9 (design 16): ask a friend to pay me — the receive screen's amount entry, full screen; the mint picker and memo open as sheets on top. */
export function RequestPaymentScreen({ target, mints, onSent, onClose }: RequestPaymentScreenProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const open = !!target
  // A full-screen layer owns the keyboard like a sheet does: focus stays in, the screen behind is inert, Escape goes back.
  const { onEntryComplete, restoreFocus } = useFocusTrap(open, ref)
  useEscapeDismiss(open, onClose)
  useEffect(() => {
    if (!open) return
    onEntryComplete()
    return restoreFocus
  }, [open, onEntryComplete, restoreFocus])
  if (!target) return null
  // Portalled: the address book's own layout must not clip or move a full-screen layer.
  return createPortal(
    <div ref={ref} role="dialog" aria-label={t('contacts.request.title', { name: target.name })} tabIndex={-1} className="fixed inset-0 z-[55] flex flex-col bg-background pt-safe outline-none animate-in fade-in duration-200">
      <Body key={target.pubkey} target={target} mints={mints} onSent={onSent} onClose={onClose} />
    </div>,
    document.body,
  )
}

function Body({ target, mints, onSent, onClose }: Omit<RequestPaymentScreenProps, 'target'> & { target: RelationSheetTarget }) {
  const { t } = useTranslation()
  const { request, busy } = useRequestPayment()
  const [mintUrl, setMintUrl] = useState(mints[0] ?? '')
  const [mintOpen, setMintOpen] = useState(false)
  const [error, setError] = useState('')
  const { getDisplayName, getIconUrl } = useMintMetadata(mints)

  const submit = async ({ amount, memo }: { amount: number; memo: string }) => {
    if (busy || !Number.isSafeInteger(amount) || amount <= 0) return
    // Nothing to receive on: say so instead of doing nothing.
    if (!mintUrl) return setError(t('contacts.request.noMint'))
    setError('')
    const outcome = await request(target.pubkey, { amount, mintUrl, description: memo.trim() || undefined })
    if (outcome.ok) onSent(target.name)
    else if (outcome.message) setError(outcome.message)
  }

  return (
    <>
      <ReceiveAmountStep
        title={t('contacts.request.title', { name: target.name })}
        confirmLabel={t('contacts.request.submit')}
        mintUrl={mintUrl || null}
        mintDisplayName={mintUrl ? getDisplayName(mintUrl) : ''}
        mintIconUrl={mintUrl ? getIconUrl(mintUrl) : null}
        onEditMint={() => setMintOpen(true)}
        initialAmount={0}
        initialMemo=""
        isLoading={busy}
        notice={
          <>
            {error && <p role="alert" className="pb-2 text-center text-caption text-accent-danger">{error}</p>}
            <p className="pb-3 text-center text-caption text-foreground-muted">{t('contacts.request.note', { days: DAYS, name: target.name })}</p>
          </>
        }
        onConfirm={(data) => void submit(data)}
        onBack={onClose}
      />
      <MintSelectBottomSheet
        isOpen={mintOpen}
        onClose={() => setMintOpen(false)}
        onSelect={(url) => { setMintUrl(url); setMintOpen(false) }}
        selectedMintUrl={mintUrl}
        mintUrls={mints}
        allowEmpty
      />
    </>
  )
}
