import { useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from './BottomSheet'
import { Button } from './Button'
import { UsageStatsDisclosure } from './UsageStatsDisclosure'

export interface UsageStatsSheetProps {
  isOpen: boolean
  /**
   * 'choose': consent prompt (onboarding, existing users). Not dismissible; only the two buttons end it.
   * 'info': detail view only (Settings), closes normally.
   */
  mode: 'choose' | 'info'
  /** choose mode: called with the user's decision. */
  onChoose?: (enabled: boolean) => void
  /** info mode: called when the sheet is closed. */
  onClose?: () => void
}

const noop = () => {}
const TITLE_ID = 'usage-stats-sheet-title'

interface SheetBodyProps {
  mode: UsageStatsSheetProps['mode']
  onChoose?: (enabled: boolean) => void
  onClose?: () => void
}

/** Mounted only while the sheet is open, so every open starts on the right view. */
function SheetBody({ mode, onChoose, onClose }: SheetBodyProps) {
  const { t, i18n } = useTranslation()
  // Korean wraps between syllables by default; keep words whole (not for ja/zh, which have no spaces).
  const wordBreak = i18n.language?.startsWith('ko') ? 'break-keep' : ''
  const choose = mode === 'choose'
  const [view, setView] = useState<'main' | 'detail'>(choose ? 'main' : 'detail')
  const titleRef = useRef<HTMLHeadingElement>(null)

  // Focus the heading (not a button) so neither choice looks preselected; also on view change.
  useEffect(() => {
    titleRef.current?.focus()
  }, [view])

  const detail = view === 'detail'

  return (
    <div data-testid="usage-stats-sheet" className={`flex flex-col min-h-0 flex-1 ${wordBreak}`}>
      <div className={`shrink-0 px-5 ${choose ? 'pt-6' : 'pt-1'} pb-2 flex items-center gap-2`}>
        {detail && choose && (
          <button
            type="button"
            aria-label={t('common.back')}
            onClick={() => setView('main')}
            className="w-10 h-10 -ml-2 rounded-lg flex items-center justify-center hover:bg-foreground/[0.04] active:bg-foreground/[0.06] transition-colors"
          >
            <ArrowLeft className="w-[22px] h-[22px] text-foreground" strokeWidth={1.8} />
          </button>
        )}
        <h2
          id={TITLE_ID}
          ref={titleRef}
          tabIndex={0}
          className="text-subtitle font-semibold text-foreground outline-none"
        >
          {detail ? t('usageStats.detailTitle') : t('usageStats.title')}
        </h2>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pb-3">
        {detail ? (
          <UsageStatsDisclosure />
        ) : (
          <>
            <p className="text-body text-foreground-muted">{t('usageStats.body')}</p>
            <button
              type="button"
              onClick={() => setView('detail')}
              className="mt-3 text-caption font-medium text-brand underline underline-offset-2 active:opacity-60"
            >
              {t('usageStats.link')}
            </button>
          </>
        )}
      </div>

      <div className="shrink-0 px-5 pt-3 pb-app">
        {choose ? (
          <>
            <div className="flex gap-2">
              <Button variant="secondary" size="lg" className="flex-1" onClick={() => onChoose?.(true)}>
                {t('usageStats.accept')}
              </Button>
              <Button variant="secondary" size="lg" className="flex-1" onClick={() => onChoose?.(false)}>
                {t('usageStats.decline')}
              </Button>
            </div>
            {!detail && (
              <p className="text-caption text-foreground-muted text-center mt-3">{t('usageStats.footnote')}</p>
            )}
          </>
        ) : (
          <Button variant="secondary" size="lg" className="w-full" onClick={onClose}>
            {t('common.close')}
          </Button>
        )}
      </div>
    </div>
  )
}

/** Short consent sheet with the full "what is sent" detail one tap away, inside the same sheet. */
export function UsageStatsSheet({ isOpen, mode, onChoose, onClose }: UsageStatsSheetProps) {
  const choose = mode === 'choose'
  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={choose ? noop : (onClose ?? noop)}
      dismissible={!choose}
      disableDrag={choose}
      showHandle={!choose}
      scrollable={false}
      portal
      sheetClassName="bg-background-elevated rounded-t-sheet overflow-hidden flex flex-col max-h-[80vh]"
      ariaLabelledBy={TITLE_ID}
    >
      <SheetBody mode={mode} onChoose={onChoose} onClose={onClose} />
    </BottomSheet>
  )
}
