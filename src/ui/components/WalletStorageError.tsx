import { useTranslation } from 'react-i18next'
import { Button } from '@/ui/components/common/Button'
import { TEST_IDS } from '@/ui/lib/test-ids'

export interface WalletStorageErrorProps {
  kind: 'upgrade-failed' | 'newer-version'
  onRetry: () => void
  onContact: () => void
  retrying?: boolean
}

/**
 * Blocking full-page state for a wallet database that cannot be opened.
 * Deliberately has no logout/reset/delete control: the funds are still intact.
 */
export function WalletStorageError({ kind, onRetry, onContact, retrying = false }: WalletStorageErrorProps) {
  const { t } = useTranslation()
  const section = kind === 'upgrade-failed' ? 'upgradeFailed' : 'newerVersion'

  return (
    <div
      role="alert"
      data-testid={TEST_IDS.walletStorageError.root}
      className="h-full min-h-screen bg-background text-foreground font-primary flex flex-col items-center justify-center p-6 pt-safe"
    >
      <div className="flex flex-col items-center gap-4 text-center max-w-xs w-full">
        <div
          aria-hidden
          className="w-16 h-16 rounded-full bg-accent-danger/10 text-accent-danger flex items-center justify-center text-title font-bold"
        >
          !
        </div>
        <h1 className="text-title font-bold">{t(`walletStorageError.${section}.title`)}</h1>
        <p className="text-foreground-muted text-caption">{t(`walletStorageError.${section}.body`)}</p>
        <div className="mt-4 flex flex-col gap-3 w-full">
          <Button
            size="lg"
            className="w-full focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:ring-offset-2"
            onClick={onRetry}
            disabled={retrying}
            data-testid={TEST_IDS.walletStorageError.retry}
          >
            {retrying ? t('walletStorageError.retrying') : t('walletStorageError.retry')}
          </Button>
          <Button
            variant="secondary"
            size="lg"
            className="w-full focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:ring-offset-2"
            onClick={onContact}
            data-testid={TEST_IDS.walletStorageError.contact}
          >
            {t('walletStorageError.contact')}
          </Button>
        </div>
      </div>
    </div>
  )
}
