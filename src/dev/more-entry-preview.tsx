/**
 * Dev-only preview of the More tab's services block.
 *
 *   /?preview=more-entry[&lang=ko|en|ja|es|id]
 *
 * Only reachable from main.tsx's `import.meta.env.DEV` branch, so production builds drop it.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { changeLanguage } from '@/i18n'
import { MORE_SERVICES, getVisibleMoreServices } from '@/ui/config/more-services'
import { MoreServicesSection } from '@/ui/screens/Settings/MoreServicesSection'

export function mountMoreEntryPreview(root: HTMLElement, search: string = window.location.search): void {
  const lang = new URLSearchParams(search).get('lang')
  if (lang === 'ko' || lang === 'en' || lang === 'ja' || lang === 'es' || lang === 'id') changeLanguage(lang)
  createRoot(root).render(
    <StrictMode>
      <div className="mx-auto bg-background min-h-dvh" style={{ width: 'min(430px, 100vw)' }}>
        <MoreServicesSection services={getVisibleMoreServices(MORE_SERVICES)} onOpenService={() => {}} />
      </div>
    </StrictMode>,
  )
}
