import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'

/** Sheet header of the address book: title on the left, close chip on the right, no divider. */
export function ContactSheetHeader({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center justify-between gap-3 px-5 pb-3">
      <h3 id={id} className="text-subtitle font-semibold text-foreground">{title}</h3>
      <button
        type="button"
        onClick={onClose}
        aria-label={t('common.close')}
        className="relative flex h-8 w-8 shrink-0 before:absolute before:-inset-1.5 before:content-[''] items-center justify-center rounded-full bg-foreground/[0.06] text-foreground-muted active:opacity-80"
      >
        <X className="h-4 w-4" strokeWidth={1.5} absoluteStrokeWidth />
      </button>
    </div>
  )
}
