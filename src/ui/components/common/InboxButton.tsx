import { Inbox } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useInbox } from '@/ui/hooks/use-inbox'

/** The inbox icon in a screen's header (a chip with `label` text beside the icon when given): always there, with a dot when something waits for an answer. */
export function InboxButton({ onClick, className = '', label, compact = false, dot: dotOverride }: {
  onClick: () => void
  className?: string
  label?: string
  /** The 36px zone at the end of the home chip, its tap target still 44px. */
  compact?: boolean
  /** Decided by the caller (the home chip shows no dot while its phrase is out). */
  dot?: boolean
}) {
  const { t } = useTranslation()
  const attention = useInbox(false).needsAttention
  const dot = dotOverride ?? attention
  return (
    <button
      type="button"
      onClick={onClick}
      // With a visible label the accessible name starts with it (label in name).
      aria-label={label ? (dot ? `${label}, ${t('inbox.dotNote')}` : label) : t(dot ? 'inbox.openDot' : 'inbox.openLabel')}
      className={`relative flex items-center justify-center transition-colors ${label ? 'h-11 shrink-0 gap-1.5 rounded-full bg-transparent px-3 text-caption font-medium text-foreground ring-1 ring-inset ring-foreground/[0.14] active:opacity-80' : `${compact ? 'h-9 w-9 before:-inset-1' : 'h-10 w-10 before:-inset-0.5'} rounded-lg before:absolute before:content-[""] hover:bg-foreground/[0.04] active:bg-foreground/[0.06]`} ${className}`}
    >
      <Inbox className={`${label ? 'h-[18px] w-[18px]' : 'h-[22px] w-[22px]'} text-foreground`} strokeWidth={1.5} absoluteStrokeWidth />
      {label && <span className="whitespace-nowrap">{label}</span>}
      {dot && <span aria-hidden className={`absolute h-2 w-2 rounded-full bg-foreground ${label ? 'left-[26px] top-2.5' : compact ? 'right-1.5 top-1.5' : 'right-2 top-2'}`} />}
    </button>
  )
}
