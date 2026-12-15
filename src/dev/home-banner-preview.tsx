/**
 * Dev-only preview of the payout status chip on a stand-in home screen.
 *
 *   /?preview=home-banner[&state=normal|urgent|waiting|done|refunded|stopped|none][&lang=ko|en|ja|es|id]
 *
 * Reached only from main.tsx's `import.meta.env.DEV` branch, so production builds drop it.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { changeLanguage } from '@/i18n'
import { HomeBannerPreview } from './HomeBannerPreview'
import { previewPayout, type BannerState } from './home-banner-payout'

export function mountHomeBannerPreview(root: HTMLElement, search: string = window.location.search): void {
  const params = new URLSearchParams(search)
  const requested = params.get('state')
  const STATES: BannerState[] = ['urgent', 'waiting', 'done', 'refunded', 'stopped', 'none']
  const state: BannerState = STATES.find((candidate) => candidate === requested) ?? 'normal'
  const lang = params.get('lang')
  if (lang === 'ko' || lang === 'en' || lang === 'ja' || lang === 'es' || lang === 'id') changeLanguage(lang)

  createRoot(root).render(
    <StrictMode>
      <HomeBannerPreview state={state} payout={previewPayout(state)} />
    </StrictMode>,
  )
}
