import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, SquarePen } from 'lucide-react'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { PAYMENT_REQUEST } from '@/core/constants'
import { useMintMetadata } from '@/ui/hooks/use-mint-metadata'
import { MintIcon } from '@/ui/components/common/MintIcon'
import { AmountEntry } from '@/ui/components/payment/AmountEntry'
import { MintSelectBottomSheet } from '@/ui/components/payment/MintSelectBottomSheet'
import { MemoSheet } from '@/ui/screens/Send/MemoSheet'
import { hapticTap } from '@/ui/utils/haptic'
import { useRequestPayment } from '@/ui/hooks/use-request-payment'
import { ContactSheetHeader } from './ContactSheetHeader'
import type { RelationSheetTarget } from './RelationSheets'

const DAYS = Math.round(PAYMENT_REQUEST.TTL_MS / (24 * 60 * 60 * 1000))

export interface RequestPaymentSheetProps {
  target: RelationSheetTarget | null
  /** The wallet's mints: the first is the default, a choice is shown only when there is more than one. */
  mints: string[]
  /** The request went out: the owner closes the sheet and says so. */
  onSent: (name: string) => void
  onClose: () => void
}

/** F9 (design 16): the receive screen's amount entry in a sheet; mint and memo open a second sheet on top. */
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
  const [mintOpen, setMintOpen] = useState(false)
  const [memoOpen, setMemoOpen] = useState(false)
  const [error, setError] = useState('')
  // Bumped on reset: AmountEntry keeps its own fiat draft, a plain setAmount('') would leave it stale.
  const [entryKey, setEntryKey] = useState(0)
  const { getDisplayName, getIconUrl } = useMintMetadata(mints)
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
      <AmountEntry
        key={entryKey}
        value={amount}
        onChange={(next) => { setAmount(next.slice(0, 9)); setError('') }}
        emptyPrompt={t('receive.amount.prompt')}
        heroClassName="min-h-[150px]"
        topSlot={
          <button
            type="button"
            onClick={() => { hapticTap(); setMintOpen(true) }}
            className="mx-auto flex items-center justify-center gap-2 pt-1 pb-1"
          >
            <MintIcon iconUrl={getIconUrl(mintUrl) ?? undefined} imgSize="w-6 h-6" className="w-6 h-6" circle />
            <span className="text-body font-medium text-foreground truncate max-w-[220px]">{mintUrl ? getDisplayName(mintUrl) : ''}</span>
            <ChevronDown className="w-4 h-4 text-foreground-muted shrink-0" strokeWidth={2} />
          </button>
        }
        middleSlot={
          <button
            type="button"
            onClick={() => { hapticTap(); setMemoOpen(true) }}
            className="mx-auto mb-4 flex min-h-[44px] items-center gap-1.5 px-4 text-subtitle font-medium text-foreground-muted active:text-foreground"
          >
            <SquarePen className="h-4 w-4" />
            {memo || t('receive.amount.addMemo')}
          </button>
        }
        bottomSlot={
          <div className="px-6 pb-app">
            {error && <p role="alert" className="pb-2 text-center text-caption text-accent-danger">{error}</p>}
            <p className="pb-3 text-center text-caption text-foreground-muted">{t('contacts.request.note', { days: DAYS, name: target.name })}</p>
            <div className="flex gap-3">
              <Button
                variant="secondary"
                size="xl"
                disabled={busy}
                onClick={() => { hapticTap(); setAmount(''); setEntryKey((k) => k + 1) }}
                className="flex-none px-6"
              >
                {t('common.reset')}
              </Button>
              <Button variant="brand" size="xl" loading={busy} disabled={!ready} onClick={() => void submit()} className="flex-1">
                {t('contacts.request.submit')}
              </Button>
            </div>
          </div>
        }
      />
      <MintSelectBottomSheet
        isOpen={mintOpen}
        onClose={() => setMintOpen(false)}
        onSelect={(url) => { setMintUrl(url); setMintOpen(false) }}
        selectedMintUrl={mintUrl}
        mintUrls={mints}
        allowEmpty
      />
      <MemoSheet isOpen={memoOpen} memo={memo} onSave={setMemo} onClose={() => setMemoOpen(false)} />
    </>
  )
}
