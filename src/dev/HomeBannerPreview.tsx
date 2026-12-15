import { useState } from 'react'
import { Home, QrCode, ScanLine, User } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { HomeRecentCard } from '@/ui/components/wallet/HomeRecentCard'
import { swapOutToRecentRow } from '@/ui/components/wallet/homeRecentRow'
import { SwapOutStatusPill } from '@/ui/components/wallet/SwapOutStatusPill'
import { SwapOutProgressModal } from '@/ui/screens/SwapOut/SwapOutProgress'
import { useAppStore } from '@/store'
import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'
import type { BannerState } from './home-banner-payout'

const HISTORY = [
  { title: 'Received', sub: 'Today 14:02', amount: '+ ฿ 21,000' },
  { title: 'Sent', sub: 'Yesterday', amount: '− ฿ 8,400' },
  { title: 'Received', sub: 'Mon', amount: '+ ฿ 50,000' },
]

/** A stand-in home screen: profile row, balance, mint card, empty space, history, tab bar. */
export function HomeBannerPreview({ state, payout }: { state: BannerState; payout: SwapOutView }) {
  const [detailId, setDetailId] = useState<string | null>(null)
  const [acknowledged, setAcknowledged] = useState(false)
  const setSwapOuts = useAppStore((s) => s.setSwapOuts)
  const { t } = useTranslation()

  return (
    <div
      className="relative mx-auto flex flex-col overflow-hidden bg-gradient-to-b from-[#E4E8FF] via-[#F1F3FF] to-[#F8F9FC]"
      style={{ width: 'min(430px, 100vw)', height: '100dvh', transform: 'translateZ(0)' }}
    >
      <header className="flex items-center justify-between px-5 pt-4 h-16 shrink-0">
        <button
          type="button"
          aria-label="Profile"
          className="w-10 h-10 rounded-full bg-white/80 border border-white shadow-[0_4px_10px_-3px_rgba(17,24,39,0.18),inset_0_1px_0_rgba(255,255,255,0.9)] flex items-center justify-center text-foreground-muted"
        >
          <User className="w-5 h-5" />
        </button>
        {state !== 'none' && !acknowledged && (
          <SwapOutStatusPill
            payout={payout}
            onAcknowledge={() => setAcknowledged(true)}
            onOpen={(p) => {
              setSwapOuts([p])
              setDetailId(p.id)
            }}
          />
        )}
      </header>

      <section className="px-5 pt-2 pb-5 text-center">
        <p className="text-label text-foreground-muted">Total balance</p>
        <p className="text-[40px] leading-tight font-bold text-foreground">฿ 120,000</p>
        <p className="text-label text-foreground-muted">≈ $98.40</p>
      </section>

      <section className="px-5">
        <div className="rounded-3xl bg-gradient-to-br from-brand to-[#7C83E8] p-5 text-white shadow-[0_18px_30px_-12px_rgba(80,90,200,0.55),inset_0_1px_0_rgba(255,255,255,0.35)]">
          <p className="text-label opacity-80">Mint 1</p>
          <p className="text-[28px] font-semibold">฿ 120,000</p>
        </div>
      </section>

      <div className="flex-1" />

      {state !== 'none' && (
        <section className="px-5 pb-3">
          <HomeRecentCard row={swapOutToRecentRow(payout, t)} onPress={() => setDetailId(payout.id)} />
        </section>
      )}

      <section className="px-5 pb-3">
        <p className="text-label text-foreground-muted pb-2">History</p>
        <div className="rounded-2xl bg-white/80 border border-white shadow-[0_10px_24px_-14px_rgba(17,24,39,0.25),inset_0_1px_0_rgba(255,255,255,0.9)] divide-y divide-foreground/[0.06]">
          {HISTORY.map((row) => (
            <div key={row.sub} className="flex items-center justify-between px-4 py-3">
              <div>
                <p className="text-body text-foreground">{row.title}</p>
                <p className="text-caption text-foreground-muted">{row.sub}</p>
              </div>
              <p className="text-body font-medium text-foreground">{row.amount}</p>
            </div>
          ))}
        </div>
      </section>

      <nav className="h-16 shrink-0 flex items-center justify-around bg-white/80 border-t border-white text-foreground-muted">
        <Home className="w-6 h-6 text-brand" />
        <ScanLine className="w-6 h-6" />
        <QrCode className="w-6 h-6" />
        <User className="w-6 h-6" />
      </nav>

      <SwapOutProgressModal payoutId={detailId} onClose={() => setDetailId(null)} />
    </div>
  )
}
