/**
 * Dev-only More screen with the real bottom navigation, sized like an iPhone (safe area 34px).
 *
 *   /?preview=more-screen[&lang=ko|en|ja|es|id]
 *
 * Only reachable from main.tsx's `import.meta.env.DEV` branch, so production builds drop it.
 */
import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Cog6ToothIcon, IdentificationIcon, WalletIcon } from '@heroicons/react/24/outline'
import { changeLanguage } from '@/i18n'
import { ServiceContext } from '@/ui/hooks/service-context-value'
import { MainTabToolbar } from '@/ui/components/layout/TabToolbar'
import { SettingsMainList } from '@/ui/screens/Settings/SettingsMainList'
import type { ServiceRegistry } from '@/core/ports/driving/service-registry'

function icon(node: ReactNode) {
  return node
}

export function mountMoreScreenPreview(root: HTMLElement, search: string = window.location.search): void {
  const lang = new URLSearchParams(search).get('lang')
  if (lang === 'ko' || lang === 'en' || lang === 'ja' || lang === 'es' || lang === 'id') changeLanguage(lang)
  // An iPhone with a home indicator: the browser reports no inset, so set it by hand.
  document.documentElement.style.setProperty('--safe-area-inset-bottom', '34px')

  const services = { swapOut: { isEnabled: () => true } } as unknown as ServiceRegistry
  const navItems = [
    { id: 'wallet', label: 'Wallet', icon: icon(<WalletIcon className="w-[20px] h-[20px]" />), activeIcon: icon(<WalletIcon className="w-[20px] h-[20px]" />) },
    { id: 'contacts', label: 'Contacts', icon: icon(<IdentificationIcon className="w-[20px] h-[20px]" />), activeIcon: icon(<IdentificationIcon className="w-[20px] h-[20px]" />) },
    { id: 'more', label: 'More', icon: icon(<Cog6ToothIcon className="w-[20px] h-[20px]" />), activeIcon: icon(<Cog6ToothIcon className="w-[20px] h-[20px]" />) },
  ]

  createRoot(root).render(
    <StrictMode>
      <ServiceContext.Provider value={services}>
        <div className="flex flex-col bg-background" style={{ height: '100dvh' }}>
          <header className="h-14 shrink-0 flex items-center justify-center text-subtitle font-semibold">More</header>
          <SettingsMainList onNavigate={() => {}} onOpenLogout={() => {}} onOpenService={() => {}} />
        </div>
        <MainTabToolbar navItems={navItems} activeTab="more" onTabSelect={() => {}} onScan={() => {}} />
      </ServiceContext.Provider>
    </StrictMode>,
  )
}
