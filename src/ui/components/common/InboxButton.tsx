import { Inbox } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useInbox } from '@/ui/hooks/use-inbox'

/** The inbox icon in a screen's header: always there, with a dot when something waits for an answer. */
export function InboxButton({ onClick, className = '' }: { onClick: () => void; className?: string }) {
  const { t } = useTranslation()
  const dot = useInbox(false).needsAttention
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t(dot ? 'inbox.openDot' : 'inbox.openLabel')}
      className={`relative flex h-10 w-10 items-center justify-center rounded-lg transition-colors hover:bg-foreground/[0.04] active:bg-foreground/[0.06] ${className}`}
    >
      <Inbox className="h-[22px] w-[22px] text-foreground" strokeWidth={1.5} absoluteStrokeWidth />
      {dot && <span aria-hidden className="absolute right-2 top-2 h-2 w-2 rounded-full bg-foreground" />}
    </button>
  )
}
