/**
 * Dev-only gallery of every payout state (progress screen + recent-row text).
 *
 *   /?preview=swap-states[&lang=ko|en|ja|es|id]
 *
 * Only reachable from main.tsx's `import.meta.env.DEV` branch, so production builds drop it.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { changeLanguage } from '@/i18n'
import { SwapStatesPreview } from './SwapStatesPreview'

export function mountSwapStatesPreview(root: HTMLElement, search: string = window.location.search): void {
  const lang = new URLSearchParams(search).get('lang')
  if (lang === 'ko' || lang === 'en' || lang === 'ja' || lang === 'es' || lang === 'id') changeLanguage(lang)
  createRoot(root).render(
    <StrictMode>
      <SwapStatesPreview />
    </StrictMode>,
  )
}
