import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { ContactSheetHeader } from '@/ui/screens/Contacts/ContactSheetHeader'
import { shortNpub } from '@/utils/contact-relation'

type Step = 'detail' | 'mint' | 'delete' | 'block'

export interface IncomingTokenSheetProps {
  isOpen: boolean
  /** Already formatted: the amount in the user's unit, and its fiat value when there is one. */
  amount: string
  fiat?: string
  senderNpub: string
  /** The sender is in the address book under this name: they are not a stranger, and there is nobody to block. */
  senderName?: string
  mintName: string
  /** The mint is one the user already uses; a new one is asked about before receiving. */
  mintKnown: boolean
  memo?: string
  /** Other tokens this sender has waiting (not this one), for the block question. */
  otherWaiting: { count: number; amount: string }
  /** The sender is known. Without one there is nobody to block, and Block is not offered. */
  canBlock?: boolean
  /** Receives the token; for a new mint also adds it. Throws when it fails. */
  onReceive: () => Promise<void>
  onHold: () => Promise<void>
  onDelete: () => Promise<void>
  onBlock: (deleteWaiting: boolean) => Promise<void>
  onClose: () => void
}

/**
 * A token someone who is not a friend sent, waiting for the user's say (design 17: U2a, U2b, U3, U4, U5).
 * One sheet with four steps; closing it leaves the token waiting.
 */
export function IncomingTokenSheet(props: IncomingTokenSheetProps) {
  const { t } = useTranslation()
  const { isOpen, amount, fiat, senderNpub, senderName, mintName, mintKnown, memo, otherWaiting, canBlock = true, onClose } = props
  const [step, setStep] = useState<Step>('detail')
  const [busy, setBusy] = useState(false)
  const [deleteWaiting, setDeleteWaiting] = useState(false)

  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
    } catch {
      // The host has shown the error; the sheet stays open to try again.
    } finally {
      setBusy(false)
    }
  }

  // An action in flight must finish with the sheet in front of the user; closing now would orphan it.
  const close = () => {
    if (!busy) onClose()
  }

  const title =
    step === 'mint' ? t('incomingToken.mintTitle')
    : step === 'delete' ? t('incomingToken.deleteTitle')
    : step === 'block' ? t('incomingToken.blockTitle')
    : senderName ? t('incomingToken.titleFrom', { name: senderName })
    : t('incomingToken.title')

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={close}
      portal
      dismissible={!busy}
      ariaLabelledBy="incoming-token-title"
      sheetClassName="bg-background-elevated rounded-t-sheet overflow-hidden"
    >
      <div className="pt-1 pb-app">
        <ContactSheetHeader id="incoming-token-title" title={title} onClose={close} />
        <div className="px-5 space-y-4">
          {step === 'detail' && (
            <>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-body font-semibold text-foreground-muted">?</div>
                <div className="min-w-0 flex-1">
                  <p className="text-body font-semibold text-foreground truncate">{senderName ?? shortNpub(senderNpub)}</p>
                  <p className="text-caption text-foreground-muted">{senderName ? shortNpub(senderNpub) : t('incomingToken.unknown')}</p>
                </div>
              </div>
              <div>
                <p className="text-display font-semibold text-foreground">{amount}</p>
                {fiat && <p className="text-caption text-foreground-muted">≈ {fiat}</p>}
                <p className="mt-1 text-caption text-foreground-muted">
                  {memo ? `${t('incomingToken.memo', { memo })} · ` : ''}
                  {mintName} · {mintKnown ? t('incomingToken.known') : t('incomingToken.newMint')}
                </p>
              </div>
              <p className="text-caption text-foreground-muted">{t('incomingToken.note')}</p>
              <Button variant="brand" size="lg" className="w-full" loading={busy} onClick={() => (mintKnown ? void run(props.onReceive) : setStep('mint'))}>
                {t('incomingToken.receive')}
              </Button>
              <div className="flex gap-2">
                <Button variant="secondary" size="md" className="h-11 flex-1" disabled={busy} onClick={() => void run(props.onHold)}>{t('incomingToken.hold')}</Button>
                <Button variant="secondary" size="md" className="h-11 flex-1" disabled={busy} onClick={() => setStep('delete')}>{t('incomingToken.delete')}</Button>
                {canBlock && !senderName && <Button variant="secondary" size="md" className="h-11 flex-1" disabled={busy} onClick={() => setStep('block')}>{t('incomingToken.block')}</Button>}
              </div>
            </>
          )}

          {step === 'mint' && (
            <>
              <p className="text-body text-foreground-muted">{t('incomingToken.mintBody', { mint: mintName })}</p>
              <p className="text-caption text-foreground-muted">{t('incomingToken.mintMeta', { amount })}</p>
              <div className="flex gap-2">
                <Button variant="secondary" size="lg" className="flex-1" disabled={busy} onClick={() => setStep('detail')}>{t('common.cancel')}</Button>
                <Button variant="brand" size="lg" className="flex-1" loading={busy} onClick={() => void run(props.onReceive)}>{t('incomingToken.receive')}</Button>
              </div>
            </>
          )}

          {step === 'delete' && (
            <>
              <p className="text-body text-foreground-muted">{t('incomingToken.deleteBody', { amount })}</p>
              <div className="flex gap-2">
                <Button variant="secondary" size="lg" className="flex-1" disabled={busy} onClick={() => void run(props.onHold)}>{t('incomingToken.keep')}</Button>
                <Button variant="primary" size="lg" className="flex-1" loading={busy} onClick={() => void run(props.onDelete)}>{t('incomingToken.delete')}</Button>
              </div>
            </>
          )}

          {step === 'block' && (
            <>
              {/* Blocking deletes this token: the same warning as the delete step. */}
              <p className="text-body font-semibold text-foreground">{t('incomingToken.deleteTitle')}</p>
              <p className="text-body text-foreground-muted">{t('incomingToken.deleteBody', { amount })}</p>
              <p className="text-body text-foreground-muted">{t('incomingToken.blockBody')}</p>
              {otherWaiting.count > 0 && (
                <label className="flex items-center gap-2 text-body text-foreground">
                  <input type="checkbox" checked={deleteWaiting} onChange={(e) => setDeleteWaiting(e.target.checked)} />
                  {t('incomingToken.blockAlso', { count: otherWaiting.count, amount: otherWaiting.amount })}
                </label>
              )}
              <div className="flex gap-2">
                <Button variant="secondary" size="lg" className="flex-1" disabled={busy} onClick={() => setStep('detail')}>{t('common.cancel')}</Button>
                <Button variant="primary" size="lg" className="flex-1" loading={busy} onClick={() => void run(() => props.onBlock(deleteWaiting))}>{t('incomingToken.block')}</Button>
              </div>
            </>
          )}
        </div>
      </div>
    </BottomSheet>
  )
}
