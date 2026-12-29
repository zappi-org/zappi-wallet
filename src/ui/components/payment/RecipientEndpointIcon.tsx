import { CircleDot, Link, Zap } from 'lucide-react'
import zappiLogo from '@/assets/zappi.webp'
import type { ContactListAddressType as ContactAddressType } from '@/ui/hooks/use-contacts'

export type RecipientEndpointKind = 'generic' | 'lightning' | 'zappi'

interface RecipientEndpointIconProps {
  kind: RecipientEndpointKind
  className?: string
}

export function RecipientEndpointIcon({
  kind,
  className = 'h-7 w-7',
}: RecipientEndpointIconProps) {
  if (kind === 'zappi') {
    return <img src={zappiLogo} alt="" aria-hidden className={`${className} rounded-full bg-foreground/[0.04] object-contain`} data-testid="recipient-zappi-icon" />
  }

  if (kind === 'lightning') {
    return <Zap className={`${className} fill-current text-badge-lightning-text`} strokeWidth={1.8} aria-hidden data-testid="recipient-lightning-icon" />
  }

  return <CircleDot className={`${className} text-brand`} strokeWidth={1.8} aria-hidden data-testid="recipient-generic-icon" />
}

/** Contact-row glyph shared by the address book and the send-flow contact
    list, so the same contact never wears two different icons. */
export function ContactAddressIcon({ type }: { type: ContactAddressType }) {
  if (type === 'lightning') return <RecipientEndpointIcon kind="lightning" />
  if (type === 'npub') return <RecipientEndpointIcon kind="zappi" />
  return (
    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-foreground-muted">
      <Link className="h-[16px] w-[16px] text-white" aria-hidden />
    </span>
  )
}
