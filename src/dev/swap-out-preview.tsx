/**
 * Dev-only payout (swap-out) UI preview with a scripted fake provider, so the flow can be
 * walked in a browser without the regtest stack, a wallet or a PIN.
 *
 *   /?preview=swap-out[&scenario=success|payment_failed|fee_too_high|refunded]
 *                     [&speed=4000][&lang=ko|en|ja|es|id][&intro=1]
 *
 * Only reachable from main.tsx's `import.meta.env.DEV` branch, so production builds drop it.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { useAppStore } from '@/store'
import { changeLanguage } from '@/i18n'
import { setSwapOutIntroSeen } from '@/ui/utils/swap-out-intro'
import { SwapOutPreview } from './SwapOutPreview'
import { MINT, SCENARIOS, type Scenario } from './swap-out-fake'

export function mountSwapOutPreview(root: HTMLElement, search: string = window.location.search): void {
  const params = new URLSearchParams(search)
  const requested = params.get('scenario') as Scenario | null
  const scenario = requested && SCENARIOS.includes(requested) ? requested : 'success'
  const speedMs = Number(params.get('speed')) > 0 ? Number(params.get('speed')) : 4000

  const lang = params.get('lang')
  if (lang === 'ko' || lang === 'en' || lang === 'ja' || lang === 'es' || lang === 'id') changeLanguage(lang)
  if (params.has('intro')) setSwapOutIntroSeen(false)

  useAppStore.setState((state) => ({
    settings: { ...state.settings, mints: [MINT] },
    balance: { total: 500000, byMint: { [MINT]: 500000 } },
    swapOutInFlightByMint: {},
    swapOuts: [],
  }))

  createRoot(root).render(
    <StrictMode>
      <SwapOutPreview scenario={scenario} speedMs={speedMs} />
    </StrictMode>,
  )
}
