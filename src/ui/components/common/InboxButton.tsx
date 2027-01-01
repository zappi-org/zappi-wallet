import { Inbox } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useInbox } from '@/ui/hooks/use-inbox'

/** The inbox icon in a screen's header (a chip with `label` text beside the icon when given): always there, with a dot when something waits for an answer. */
export function InboxButton({ onClick, className = '', label }: { onClick: () => void; className?: string; label?: string }) {
  const { t } = useTranslation()
  const dot = useInbox(false).needsAttention
  return (
    <button
      type="button"
      onClick={onClick}
      // With a visible label the accessible name starts with it (label in name).
      aria-label={label ? (dot ? `${label}, ${t('inbox.dotNote')}` : label) : t(dot ? 'inbox.openDot' : 'inbox.openLabel')}
      className={`relative flex items-center justify-center transition-colors ${label ? 'h-11 shrink-0 gap-1.5 rounded-full bg-transparent px-3 text-caption font-medium text-foreground ring-1 ring-inset ring-foreground/[0.14] active:opacity-80' : 'h-10 w-10 rounded-lg before:absolute before:-inset-0.5 before:content-[""] hover:bg-foreground/[0.04] active:bg-foreground/[0.06]'} ${className}`}
    >
      <Inbox className={`${label ? 'h-[18px] w-[18px]' : 'h-[22px] w-[22px]'} text-foreground`} strokeWidth={1.5} absoluteStrokeWidth />
      {label && <span className="whitespace-nowrap">{label}</span>}
      {dot && <span aria-hidden className={`absolute h-2 w-2 rounded-full bg-foreground ${label ? 'left-[26px] top-2.5' : 'right-2 top-2'}`} />}
    </button>
  )
}
