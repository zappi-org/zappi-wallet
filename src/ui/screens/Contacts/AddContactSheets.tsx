import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Check, Copy, ScanLine, Share2, ChevronRight, UserPlus, UserX } from 'lucide-react'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { QRCodeDisplay } from '@/ui/components/common/QRCodeDisplay'
import { QrScannerModal } from '@/ui/components/common/QrScannerModal'
import { useCopyFeedback } from '@/ui/hooks/use-copy-feedback'
import { LIMITS } from '@/core/constants'
import { shortNpub } from '@/utils/contact-relation'
import { ContactSheetHeader } from './ContactSheetHeader'
import { fieldClass, tintButton } from './contact-styles'

/** The scanner, portalled to the body so no sheet or screen layer can cover it (a sheet's transform would pin a fixed child to it). */
export function ScannerPortal({ isOpen, onClose, onScan }: { isOpen: boolean; onClose: () => void; onScan: (result: string) => void }) {
  return createPortal(<QrScannerModal isOpen={isOpen} onClose={onClose} onScan={onScan} />, document.body)
}

/** W1 content: header, field with paste, scan and (optionally) share. A typed or pasted value goes to `onSubmit`, which says whether it was taken; a refusal is shown here, under the field. Scanning is the owner's job. */
/** A refusal that says more than a line: a title, a reason and one thing to do instead. */
export interface Refusal {
  title: string
  body: string
  action: { label: string; run: () => void }
}

export function AddContactBody({ title, onClose, onSubmit, error, refusal, busy, onTyping, onShareMine, onScan }: {
  title: string
  onClose: () => void
  /** Resolves true when the value was taken. */
  onSubmit: (value: string) => Promise<boolean>
  error: string
  refusal?: Refusal | null
  busy: boolean
  onTyping: () => void
  /** Without it the "share mine" row is left out (adding an address to an existing contact). */
  onShareMine?: () => void
  onScan: () => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')

  const submit = async (value: string) => {
    if (!value.trim() || busy) return
    if (await onSubmit(value)) setText('')
  }
  const paste = async () => {
    try {
      await submit(await navigator.clipboard.readText())
    } catch {
      // clipboard read refused: the user can still paste into the field
    }
  }

  const rowClass = 'flex w-full items-center gap-3 rounded-card bg-background px-3 py-2.5 text-left active:bg-foreground/[0.04]'
  const iconWrap = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50'
  return (
    <>
      <ContactSheetHeader id="add-contact-title" title={title} onClose={onClose} />
      <div className="px-5 pb-6 space-y-3">
        <div className="flex items-stretch gap-2">
          <input
            type="text"
            value={text}
            onChange={(e) => { setText(e.target.value); onTyping() }}
            onKeyDown={(e) => { if (e.key === 'Enter') void submit(text) }}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text')
              if (pasted) { e.preventDefault(); void submit(pasted) }
            }}
            placeholder={t('contacts.add.placeholder')}
            enterKeyHint="go"
            aria-invalid={!!error}
            aria-describedby={error ? 'add-contact-error' : undefined}
            className="flex-1 min-w-0 rounded-card border-[1.25px] border-brand bg-background-card px-3 py-3 text-body text-foreground placeholder:text-foreground-muted focus:outline-none"
          />
          <Button variant="secondary" size="md" loading={busy} onClick={() => void paste()} className={`h-auto ${tintButton}`}>{t('common.paste')}</Button>
        </div>
        {error && <p id="add-contact-error" role="alert" className="text-caption text-accent-danger">{error}</p>}
        {refusal && (
          <div role="alert" className="rounded-card bg-background p-3 space-y-3">
            <div className="flex items-start gap-3">
              <UserX className="mt-0.5 h-5 w-5 shrink-0 text-foreground-muted" strokeWidth={1.5} absoluteStrokeWidth aria-hidden />
              <div className="min-w-0">
                <p className="text-body font-semibold text-foreground">{refusal.title}</p>
                <p className="text-caption text-foreground-muted">{refusal.body}</p>
              </div>
            </div>
            <Button variant="brand" size="lg" onClick={refusal.action.run} icon={<UserPlus className="h-4 w-4" strokeWidth={1.5} absoluteStrokeWidth />} className="w-full shadow-foreground/10">
              {refusal.action.label}
            </Button>
          </div>
        )}
        <button type="button" onClick={onScan} className={rowClass}>
          <span className={iconWrap}><ScanLine className="h-4 w-4 text-brand" strokeWidth={1.5} absoluteStrokeWidth /></span>
          <span className="flex-1 min-w-0">
            <span className="block text-body font-medium text-foreground">{t('contacts.add.scan')}</span>
            <span className="block text-caption text-foreground-muted">{t('contacts.add.scanHint')}</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-foreground-muted" />
        </button>
        {onShareMine && (
          <button type="button" onClick={onShareMine} className={rowClass}>
            <span className={iconWrap}><Share2 className="h-4 w-4 text-brand" strokeWidth={1.5} absoluteStrokeWidth /></span>
            <span className="flex-1 min-w-0">
              <span className="block text-body font-medium text-foreground">{t('contacts.add.shareMine')}</span>
              <span className="block text-caption text-foreground-muted">{t('contacts.add.shareMineHint')}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-foreground-muted" />
          </button>
        )}
      </div>
    </>
  )
}

/**
 * W1 as its own sheet: the ways to add a contact.
 * `onValue` may answer with a message: the value was refused, and the message is shown in this sheet, which stays open.
 * Anything else means it was taken and the owner closes the sheet.
 */
export function AddContactSheet({ isOpen, onClose, onValue, onShareMine, title }: {
  isOpen: boolean
  onClose: () => void
  onValue: (value: string) => void | string | Refusal | Promise<void | string | Refusal>
  /** Without it the "share mine" row is left out (adding an address to an existing contact). */
  onShareMine?: () => void
  title?: string
}) {
  const { t } = useTranslation()
  const [scanning, setScanning] = useState(false)
  // Kept here, outside the sheet, so a refusal of a scanned value is still there when the sheet comes back from the scanner.
  const [error, setError] = useState('')
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [busy, setBusy] = useState(false)

  const take = async (value: string): Promise<boolean> => {
    setError('')
    setRefusal(null)
    setBusy(true)
    try {
      const answer = await onValue(value)
      if (typeof answer === 'string' && answer) { setError(answer); return false }
      if (answer && typeof answer === 'object') { setRefusal(answer); return false }
      return true
    } finally {
      setBusy(false)
    }
  }
  const close = () => { setError(''); setRefusal(null); onClose() }

  return (
    <>
      {/* The sheet is portalled above the screen, where the scanner modal lives, so it steps aside while scanning. */}
      <BottomSheet isOpen={isOpen && !scanning} onClose={close} ariaLabelledBy="add-contact-title" portal closeWhenCovered>
        <AddContactBody
          title={title ?? t('contacts.add.title')}
          onClose={close}
          onSubmit={take}
          error={error}
          refusal={refusal}
          busy={busy}
          onTyping={() => { setError(''); setRefusal(null) }}
          onShareMine={onShareMine}
          onScan={() => setScanning(true)}
        />
      </BottomSheet>
      <ScannerPortal
        isOpen={scanning}
        onClose={() => setScanning(false)}
        onScan={(result) => { setScanning(false); if (result.trim()) void take(result) }}
      />
    </>
  )
}

/** W2: my nprofile as a QR and a link. */
export function MyQrSheet({ isOpen, onClose, name, npub, link }: {
  isOpen: boolean
  onClose: () => void
  name: string
  npub: string
  /** My nprofile, with relay hints. */
  link: string
}) {
  const { t } = useTranslation()
  const { isCopied, copy, share } = useCopyFeedback()
  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} title={t('contacts.add.myQrTitle')} portal closeWhenCovered>
      <div className="px-5 pb-6 flex flex-col items-center gap-3">
        {link && (
          // Tapping the code copies the link, as the Copy button below does, and that button shows the "copied" state.
          <button type="button" onClick={() => void copy(link)} aria-label={t('contacts.add.copyLink')} className="w-full max-w-[220px] rounded-card transition-opacity active:opacity-80">
            <QRCodeDisplay value={link} />
          </button>
        )}
        <p className="text-body font-semibold text-foreground">{t('contacts.add.myName', { name })}</p>
        <p className="text-caption text-foreground-muted">{shortNpub(npub)}</p>
        <p className="text-caption text-foreground-muted text-center">{t('contacts.add.myQrBody')}</p>
        <div className="flex w-full gap-2">
          <Button variant="secondary" size="lg" disabled={!link} icon={isCopied() ? <Check className={`w-4 h-4 ${tintButton}`} /> : <Copy className="w-4 h-4" />} onClick={() => void copy(link)} className="flex-1">
            {isCopied() ? t('common.copied') : t('contacts.add.copyLink')}
          </Button>
          {/* shortcut: share() falls back to copy where Web Share is missing, so the button always works */}
          <Button variant="brand" size="lg" disabled={!link} onClick={() => void share(link)} className="flex-1">
            {t('receive.qr.share')}
          </Button>
        </div>
      </div>
    </BottomSheet>
  )
}

/** W3: a scanned or pasted person who is not a contact yet. */
export function ScanConfirmSheet({ target, busy, onSave, onClose }: {
  target: { npub: string } | null
  busy: boolean
  /** `name` is what was typed (may be empty); `request` also sends a friend request. */
  onSave: (name: string, request: boolean) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  return (
    <BottomSheet isOpen={!!target} onClose={onClose} ariaLabelledBy="confirm-contact-title" portal closeWhenCovered>
      {target && (
        <>
        <ContactSheetHeader id="confirm-contact-title" title={t('contacts.add.confirmTitle')} onClose={onClose} />
        <div className="px-5 pb-6 space-y-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-body font-semibold text-foreground">?</div>
            <div className="min-w-0">
              <p className="truncate text-body font-semibold text-foreground">{t('contacts.unnamed')}</p>
              <p className="truncate text-caption text-foreground-muted">{shortNpub(target.npub)}</p>
            </div>
          </div>
          <label className={`${fieldClass} gap-3`}>
            <span className="text-caption text-foreground-muted">{t('contacts.name')}</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, LIMITS.MAX_CONTACT_NAME_LENGTH))}
              placeholder={t('contacts.add.namePlaceholder')}
              className="flex-1 min-w-0 bg-transparent py-3 text-body font-medium text-foreground placeholder:text-foreground-muted focus:outline-none"
            />
          </label>
          <Button variant="brand" size="lg" loading={busy} onClick={() => onSave(name, true)} className="w-full shadow-foreground/10">
            {t('contacts.add.saveAndRequest')}
          </Button>
          <Button variant="secondary" size="lg" disabled={busy} onClick={() => onSave(name, false)} className={`w-full ${tintButton}`}>
            {t('contacts.add.saveOnly')}
          </Button>
        </div>
        </>
      )}
    </BottomSheet>
  )
}

/** W4: right after a save, offer the friend request once. */
export function SavedOfferSheet({ target, busy, onSend, onClose }: {
  target: { name: string } | null
  busy: boolean
  onSend: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  return (
    <BottomSheet isOpen={!!target} onClose={onClose} title={target ? t('contacts.add.savedTitle', { name: target.name }) : undefined} portal closeWhenCovered>
      {target && (
        <div className="px-5 pb-6 space-y-3">
          <p className="text-caption text-foreground-muted">{t('contacts.add.savedBody')}</p>
          <Button variant="brand" size="lg" loading={busy} onClick={onSend} className="w-full">{t('contacts.add.sendRequest')}</Button>
          <Button variant="secondary" size="lg" disabled={busy} onClick={onClose} className={`w-full ${tintButton}`}>{t('contacts.add.later')}</Button>
        </div>
      )}
    </BottomSheet>
  )
}
