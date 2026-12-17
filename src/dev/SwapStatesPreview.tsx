import { useTranslation } from 'react-i18next'
import { SwapOutProgressView } from '@/ui/screens/SwapOut/SwapOutProgress'
import { swapOutToRecentRow } from '@/ui/components/wallet/homeRecentRow'
import { SWAP_STATES, swapStateView } from './swap-states'

/** Every payout state side by side: the progress screen and the home recent-row text. */
export function SwapStatesPreview() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap gap-6 p-6 bg-background">
      {SWAP_STATES.map((state) => {
        const payout = swapStateView(state.patch)
        return (
          <section
            key={state.key}
            data-testid={`state-${state.key}`}
            className="w-[390px] rounded-2xl border border-border bg-background-elevated p-4 flex flex-col gap-3"
          >
            <h2 className="text-label font-semibold text-foreground-muted">{state.label}</h2>
            <SwapOutProgressView payout={payout} onClose={() => {}} />
            <p className="text-caption text-foreground-muted border-t border-border pt-2">
              내역 줄: {swapOutToRecentRow(payout, t).title}
            </p>
          </section>
        )
      })}
    </div>
  )
}
