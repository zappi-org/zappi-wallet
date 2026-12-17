import { ExternalLink } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { explorerTxUrl, swapOutExplorerNetwork, type ExplorerNetwork } from '@/ui/utils/explorer-url'

/** Icon link to the transaction in a block explorer. Renders nothing where there is no explorer (regtest). */
export function TxExplorerLink({
  txid,
  network = swapOutExplorerNetwork(),
}: {
  txid: string
  network?: ExplorerNetwork | null
}) {
  const { t } = useTranslation()
  const url = network ? explorerTxUrl(network, txid) : null
  if (!url) return null
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t('swapOut.explorer.open')}
      data-testid="swap-out-explorer-link"
      className="w-11 h-11 shrink-0 rounded-lg flex items-center justify-center text-foreground-muted hover:bg-foreground/[0.06] active:bg-foreground/[0.06]"
    >
      <ExternalLink className="w-4 h-4" />
    </a>
  )
}
