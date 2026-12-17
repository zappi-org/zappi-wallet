/**
 * Dev-only transaction detail for an on-chain payout, to see its fee rows.
 *
 *   /?preview=swap-fees&case=settled|settled-bumped|pending|legacy|failed[&lang=ko|en|ja|es|id]
 *
 * Only reachable from main.tsx's `import.meta.env.DEV` branch, so production builds drop it.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { changeLanguage } from '@/i18n'
import { SwapFeePreview } from './SwapFeePreview'
import { SWAP_FEE_CASES } from './swap-fee-cases'

export function mountSwapFeePreview(root: HTMLElement, search: string = window.location.search): void {
  const params = new URLSearchParams(search)
  const lang = params.get('lang')
  if (lang === 'ko' || lang === 'en' || lang === 'ja' || lang === 'es' || lang === 'id') changeLanguage(lang)
  const chosen = SWAP_FEE_CASES.find((item) => item.key === params.get('case')) ?? SWAP_FEE_CASES[0]
  createRoot(root).render(
    <StrictMode>
      <SwapFeePreview tx={chosen.tx} />
    </StrictMode>,
  )
}
