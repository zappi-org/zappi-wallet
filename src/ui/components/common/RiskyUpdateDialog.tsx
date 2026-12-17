import { useState } from 'react'
import { AlertTriangle, KeyRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Modal } from './Modal'
import { Button } from './Button'

export interface RiskyUpdateDialogProps {
  isOpen: boolean
  onClose: () => void
  /** Leaves the dialog for the recovery-phrase backup flow; the update stays pending. */
  onOpenBackup: () => void
  /** Applies the waiting update. */
  onConfirm: () => void
}

function DialogBody({ onClose, onOpenBackup, onConfirm }: Omit<RiskyUpdateDialogProps, 'isOpen'>) {
  const { t } = useTranslation()
  // Local state: Modal unmounts its children when closed, so the checkbox
  // always starts unchecked on every open.
  const [backedUp, setBackedUp] = useState(false)

  return (
    <div className="flex flex-col items-center text-center pt-2 pb-1">
      <div className="w-14 h-14 rounded-xl flex items-center justify-center mb-4 bg-accent-warning/[0.08]">
        <AlertTriangle className="w-7 h-7 text-accent-warning" />
      </div>
      <h3 className="text-subtitle font-semibold text-foreground">{t('settings.riskyUpdate.title')}</h3>
      <p className="text-body text-foreground-muted mt-1.5 max-w-[280px]">{t('settings.riskyUpdate.body')}</p>

      <Button
        variant="surface"
        size="md"
        onClick={onOpenBackup}
        icon={<KeyRound className="size-4" />}
        className="w-full mt-4"
        data-testid="risky-update-backup"
      >
        {t('settings.riskyUpdate.backupShortcut')}
      </Button>

      <label className="flex items-center gap-3 text-label text-foreground-muted cursor-pointer min-h-[44px] mt-3 self-start text-left">
        <input
          type="checkbox"
          className="w-5 h-5 accent-brand shrink-0"
          checked={backedUp}
          onChange={(event) => setBackedUp(event.target.checked)}
          data-testid="risky-update-ack"
        />
        {t('settings.riskyUpdate.confirmCheckbox')}
      </label>

      <div className="flex gap-2 w-full mt-4">
        <Button variant="secondary" size="lg" onClick={onClose} className="flex-1" data-testid="risky-update-cancel">
          {t('settings.riskyUpdate.cancel')}
        </Button>
        <Button
          variant="primary"
          size="lg"
          onClick={onConfirm}
          disabled={!backedUp}
          className="flex-1"
          data-testid="risky-update-confirm"
        >
          {t('settings.riskyUpdate.update')}
        </Button>
      </div>
    </div>
  )
}

/** Informed-consent dialog shown before applying an update flagged risky. */
export function RiskyUpdateDialog({ isOpen, onClose, onOpenBackup, onConfirm }: RiskyUpdateDialogProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} showCloseButton={false} closeOnOverlayClick={false}>
      <DialogBody onClose={onClose} onOpenBackup={onOpenBackup} onConfirm={onConfirm} />
    </Modal>
  )
}
