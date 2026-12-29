import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/ui/components/common/BottomSheet'
import { Button } from '@/ui/components/common/Button'
import { RecipientEndpointIcon } from '@/ui/components/payment/RecipientEndpointIcon'
import { ContactSheetHeader } from './ContactSheetHeader'

export interface RouteChoice {
  id: string
  /** The address as the row shows it. */
  title: string
  /** Why this way is what it is: how it arrives, the fee, or why it cannot be chosen. */
  hint: string
  kind: 'zappi' | 'lnurl' | 'other'
  disabled: boolean
}

export interface RouteSheetTarget {
  name: string
  rows: RouteChoice[]
  selectedId: string
  /** Every row is the same kind: ask for the address, not for the way. */
  sameKind: boolean
}

/** G2 / K1 / T4 / T5: where a send to a contact with several ways goes. */
export function SendRouteSheet({ target, onNext, onClose }: {
  target: RouteSheetTarget | null
  onNext: (id: string, remember: boolean) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  return (
    <BottomSheet isOpen={!!target} onClose={onClose} ariaLabelledBy="send-route-title" portal closeWhenCovered>
      {/* Keyed so each opening starts from its own preselection. */}
      {target && <RouteBody key={target.selectedId + target.rows.length} target={target} title={t(target.sameKind ? 'contacts.send.askAddressTitle' : 'contacts.send.askTitle', { name: target.name })} onNext={onNext} onClose={onClose} />}
    </BottomSheet>
  )
}

function RouteBody({ target, title, onNext, onClose }: {
  target: RouteSheetTarget
  title: string
  onNext: (id: string, remember: boolean) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState(target.selectedId)
  const [remember, setRemember] = useState(false)
  return (
    <>
      <ContactSheetHeader id="send-route-title" title={title} onClose={onClose} />
      <div className="px-5 pb-6 space-y-3">
        <div role="radiogroup" aria-labelledby="send-route-title" className="space-y-2">
          {target.rows.map((row) => {
            const on = picked === row.id
            return (
              <button
                key={row.id}
                type="button"
                role="radio"
                aria-checked={on}
                aria-disabled={row.disabled}
                onClick={() => { if (!row.disabled) setPicked(row.id) }}
                className={`flex w-full items-center gap-3 rounded-card border-[1.25px] px-3 py-3 text-left transition-colors ${
                  on ? 'border-brand bg-brand-50' : 'border-transparent bg-background'} ${row.disabled ? 'opacity-60' : ''}`}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${row.kind === 'lnurl' ? 'bg-badge-lightning-bg' : 'bg-background-card'}`}>
                  <RecipientEndpointIcon kind={row.kind === 'zappi' ? 'zappi' : row.kind === 'lnurl' ? 'lightning' : 'generic'} className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-semibold text-foreground">{row.title}</span>
                  {row.hint && <span className="block text-caption text-foreground-muted">{row.hint}</span>}
                </span>
                <span aria-hidden className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] ${on ? 'border-brand' : 'border-foreground-muted/60'}`}>
                  {on && <span className="h-2.5 w-2.5 rounded-full bg-brand" />}
                </span>
              </button>
            )
          })}
        </div>
        <label className="flex items-center gap-2 text-caption text-foreground-muted">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-brand" />
          {target.sameKind ? t('contacts.send.rememberDefault', { name: target.name }) : t('contacts.send.rememberMethod')}
        </label>
        <Button variant="brand" size="lg" onClick={() => onNext(picked, remember)} className="w-full shadow-foreground/10">
          {t('contacts.send.next')}
        </Button>
      </div>
    </>
  )
}
