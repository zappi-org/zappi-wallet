import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Ban } from 'lucide-react'
import { EmptyState } from '@/ui/components/common/EmptyState'
import { useBlockedPeople } from '@/ui/hooks/use-blocked-people'
import { useAppStore } from '@/store'
import { UnblockSheet } from '@/ui/screens/Contacts/RelationSheets'
import type { BlockedRow } from '@/utils/contact-relation'
import { SettingsDetailPage } from '../components/SettingsDetailPage'

export function BlockedPeoplePage({ onBack }: { onBack: () => void }) {
  const { t, i18n } = useTranslation()
  const addToast = useAppStore((s) => s.addToast)
  const { rows, unblock } = useBlockedPeople()
  const [target, setTarget] = useState<BlockedRow | null>(null)
  const [busy, setBusy] = useState(false)
  const date = (ms: number) => new Intl.DateTimeFormat(i18n.language, { month: 'long', day: 'numeric' }).format(ms)

  const confirm = async () => {
    if (!target) return
    setBusy(true)
    try {
      const result = await unblock(target.pubkey)
      if (!result.ok) throw new Error(result.error)
    } catch {
      addToast({ type: 'error', message: t('contacts.relation.failed'), duration: 3000 })
    } finally {
      setBusy(false)
      setTarget(null)
    }
  }

  return (
    <SettingsDetailPage title={t('settings.blockedPeople')} onBack={onBack}>
      {rows.length === 0 ? (
        <EmptyState
          icon={<Ban className="w-9 h-9" strokeWidth={1.5} />}
          title={t('settings.blockedEmptyTitle')}
          description={t('settings.blockedEmptyDescription')}
        />
      ) : (
        <>
          <p className="px-5 pt-2 pb-1 text-caption text-foreground-muted">{t('settings.blockedCount', { count: rows.length })}</p>
          <div className="bg-background-card">
            {rows.map((row) => (
              <div key={row.pubkey} className="flex items-center gap-3 px-4 py-3.5 border-b border-border/40 last:border-b-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-body font-semibold text-foreground">
                  {row.isContact ? row.name.trim().charAt(0).toUpperCase() : '?'}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-body font-medium text-foreground truncate">{row.name}</p>
                  <p className="text-caption text-foreground-muted truncate">
                    {t(row.isContact ? 'settings.blockedNoteContact' : 'settings.blockedNoteOther', { date: date(row.blockedAt) })}
                  </p>
                </div>
                <button
                  onClick={() => setTarget(row)}
                  className="shrink-0 px-2 py-2 text-caption font-semibold text-foreground active:opacity-60"
                >
                  {t('contacts.relation.unblock')}
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      <UnblockSheet
        target={target && { pubkey: target.pubkey, name: target.name, npub: target.npub }}
        title={t('settings.unblockTitle', { name: target?.name })}
        body={t('settings.unblockBody', { name: target?.name })}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onConfirm={() => void confirm()}
        onClose={() => setTarget(null)}
      />
    </SettingsDetailPage>
  )
}
