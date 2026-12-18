import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScreenHeader } from '@/ui/components/common/ScreenHeader'
import { Button } from '@/ui/components/common/Button'
import { CountdownTimer } from '@/ui/components/common/CountdownTimer'
import { MintSelectBottomSheet } from '@/ui/components/payment/MintSelectBottomSheet'
import { ProviderMark } from '@/ui/components/payment/ProviderMark'
import { useFormatSats } from '@/utils/format'
import { useAppStore } from '@/store'
import { useMintMetadata } from '@/ui/hooks/use-mint-metadata'
import { useUsageFlow } from '@/ui/hooks/use-usage-flow'
import { useSwapOut } from '@/ui/hooks/use-swap-out'
import { translateError } from '@/ui/utils/error-i18n'
import { spendableByMint } from '@/store/selectors'
import type { BaseError } from '@/core/errors/base'
import type {
  SwapOutOffer,
  SwapOutQuoteView,
  SwapOutView,
} from '@/core/ports/driving/swap-out.usecase'
import { SwapOutProgressView } from './SwapOutProgress'
import { SwapOutProviderStep } from './SwapOutProviderStep'
import { SwapOutAmountStep } from './SwapOutAmountStep'
import { SwapOutHelpButton, SwapOutIntroSheet } from './SwapOutIntroSheet'
import { isSwapOutIntroSeen, setSwapOutIntroSeen } from '@/ui/utils/swap-out-intro'
import { SwapOutNotifySheet } from './SwapOutNotifySheet'
import { isSwapOutNotifySeen, setSwapOutNotifySeen } from '@/ui/utils/swap-out-notify'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { GroupedAddress } from './GroupedAddress'
import { shortenIdentifier, type PayoutFormValues } from './payout-form'
import {
  isSwapOutTerminalStage,
  swapOutStageLabel,
} from '@/ui/utils/swap-out-labels'

type FlowStep = 'provider' | 'amount' | 'confirm' | 'progress'

export interface SwapOutFlowProps {
  address?: string
  amountSats?: number
  onClose: () => void
  /** Persists settings (same handler the settings screen uses). */
  onSaveSettings?: (settings: Record<string, unknown>) => Promise<void>
}

export function SwapOutFlow({ address, amountSats, onClose, onSaveSettings }: SwapOutFlowProps) {
  const { t } = useTranslation()
  const formatSats = useFormatSats()
  const settings = useAppStore((state) => state.settings)
  const balance = useAppStore((state) => state.balance)
  const inFlight = useAppStore((state) => state.swapOutInFlightByMint ?? {})
  const addToast = useAppStore((state) => state.addToast)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const pushSupported = useServiceRegistry().pushNotifications.supported
  const payouts = useAppStore((state) => state.swapOuts ?? [])
  const { listOffers, quote: quotePayout, start: startPayout, get } = useSwapOut()
  const { getDisplayName, getIconUrl } = useMintMetadata(settings.mints)

  const spendable = useMemo(
    () => spendableByMint(balance.byMint, inFlight),
    [balance.byMint, inFlight],
  )
  const mintUrls = useMemo(
    () => settings.mints.filter((mintUrl) => (spendable[mintUrl] ?? 0) > 0),
    [settings.mints, spendable],
  )

  const [step, setStep] = useState<FlowStep>('provider')
  // Usage statistics: one attempt per mounted flow; success = the payout was started ('progress').
  const usage = useUsageFlow('swap_out')
  useEffect(() => { usage.start() }, [usage])
  useEffect(() => {
    usage.step(step)
    if (step === 'progress') usage.ok()
  }, [usage, step])
  const [offers, setOffers] = useState<SwapOutOffer[] | null>(null)
  const [offersLoading, setOffersLoading] = useState(true)
  const [offersError, setOffersError] = useState<BaseError | null>(null)
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null)
  const [formValues, setFormValues] = useState<PayoutFormValues>(() => ({
    amountText: amountSats && amountSats > 0 ? String(amountSats) : '',
    amountSide: 'send',
    address: address ?? '',
  }))
  const [mintUrl, setMintUrl] = useState<string | null>(mintUrls[0] ?? settings.mints[0] ?? null)
  const [mintSheetOpen, setMintSheetOpen] = useState(false)
  const [introSeen, setIntroSeen] = useState(isSwapOutIntroSeen)
  const [introOpen, setIntroOpen] = useState(() => !isSwapOutIntroSeen())
  // Offered once, right after the intro (or straight away when the intro was dismissed for good).
  const [notifyOpen, setNotifyOpen] = useState(
    () => isSwapOutIntroSeen() && !isSwapOutNotifySeen() && pushSupported,
  )
  const [quoteRequest, setQuoteRequest] = useState<{ sendAmount: number; destination: string } | null>(null)
  const [quote, setQuote] = useState<SwapOutQuoteView | null>(null)
  const [payout, setPayout] = useState<SwapOutView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [quoting, setQuoting] = useState(false)
  const [starting, setStarting] = useState(false)
  const [quoteExpired, setQuoteExpired] = useState(false)
  const startLockRef = useRef(false)
  const offersEpochRef = useRef(0)
  const quoteEpochRef = useRef(0)

  const selectedBalance = mintUrl ? spendable[mintUrl] ?? 0 : 0
  const selectedOffer = offers?.find((offer) => offer.offerId === selectedOfferId) ?? null

  const fetchOffers = useCallback(async () => {
    const epoch = ++offersEpochRef.current
    const result = await listOffers()
    if (epoch !== offersEpochRef.current) return
    setOffersLoading(false)
    if (!result.ok) {
      setOffersError(result.error)
      usage.fail(result.error)
      return
    }
    const next = result.value
    setOffersError(null)
    setOffers(next)
    setSelectedOfferId((current) =>
      current !== null && next.some((offer) => offer.offerId === current)
        ? current
        : next[0]?.offerId ?? null,
    )
  }, [listOffers, usage])

  useEffect(() => {
    void fetchOffers()
  }, [fetchOffers])

  const handleRetryOffers = useCallback(() => {
    setOffersLoading(true)
    setOffersError(null)
    usage.resume()
    void fetchOffers()
  }, [fetchOffers, usage])

  const requestQuote = useCallback(
    async (request: { sendAmount: number; destination: string }) => {
      if (!mintUrl || !selectedOfferId || startLockRef.current) return
      const epoch = ++quoteEpochRef.current
      setQuoteRequest(request)
      setQuoting(true)
      setError(null)
      usage.resume()
      const result = await quotePayout({
        offerId: selectedOfferId,
        sendAmount: request.sendAmount,
        destination: request.destination,
        mintUrl,
      })
      if (epoch !== quoteEpochRef.current) return
      setQuoting(false)
      if (startLockRef.current) return
      if (!result.ok) {
        const cause = result.error
        usage.fail(cause)
        if ('minAmount' in cause && 'maxAmount' in cause) {
          setError(
            t('swapOut.outOfRange', {
              min: formatSats(Number(cause.minAmount)),
              max: formatSats(Number(cause.maxAmount)),
            }),
          )
        } else {
          setError(translateError(cause, t))
        }
        return
      }
      setQuote(result.value)
      setQuoteExpired(false)
      setStep('confirm')
    },
    [mintUrl, selectedOfferId, quotePayout, t, formatSats, usage],
  )

  const handleRequote = useCallback(() => {
    if (quoteRequest) void requestQuote(quoteRequest)
  }, [quoteRequest, requestQuote])

  const handleConfirm = useCallback(async () => {
    if (!quote || !mintUrl || startLockRef.current || quoteExpired) return
    startLockRef.current = true
    setStarting(true)
    setError(null)
    usage.resume()
    try {
      const result = await startPayout({ quoteId: quote.quoteId, mintUrl })
      if (!result.ok) {
        usage.fail(result.error)
        setError(translateError(result.error, t))
        return
      }
      setPayout(result.value)
      setStep('progress')
    } finally {
      startLockRef.current = false
      setStarting(false)
    }
  }, [quote, mintUrl, quoteExpired, startPayout, t, usage])

  const offerNotify = useCallback(() => {
    if (pushSupported && !isSwapOutNotifySeen()) setNotifyOpen(true)
  }, [pushSupported])

  const saveSettings = useCallback(
    async (updates: Record<string, unknown>) => {
      updateSettings(updates)
      await onSaveSettings?.({ ...settings, ...updates })
    },
    [updateSettings, onSaveSettings, settings],
  )

  const handleQuoteExpired = useCallback(() => setQuoteExpired(true), [])

  const invalidatePendingQuote = useCallback(() => {
    quoteEpochRef.current += 1
    setQuoting(false)
  }, [])

  const handleConfirmBack = useCallback(() => {
    if (startLockRef.current) return
    invalidatePendingQuote()
    setError(null)
    setStep('amount')
  }, [invalidatePendingQuote])

  const livePayout = payout
    ? payouts.find((candidate) => candidate.id === payout.id) ?? payout
    : null

  useEffect(() => {
    if (!payout || isSwapOutTerminalStage(payout.stage)) return
    const timer = setInterval(() => {
      void get(payout.id).then((latest) => {
        if (latest) setPayout(latest)
      })
    }, 3000)
    return () => clearInterval(timer)
  }, [payout, get])

  return (
    <div className="fixed inset-0 z-50 bg-background flex flex-col pt-safe overflow-hidden" data-testid="swap-out-flow">
      {step === 'provider' && (
        <SwapOutProviderStep
          offers={offers}
          loading={offersLoading}
          error={offersError ? translateError(offersError, t) : null}
          selectedOfferId={selectedOfferId}
          onSelect={setSelectedOfferId}
          onRetry={handleRetryOffers}
          onNext={() => {
            setError(null)
            setStep('amount')
          }}
          onBack={onClose}
          onHelp={() => setIntroOpen(true)}
        />
      )}

      {step === 'amount' && selectedOffer && (
        <>
          <SwapOutAmountStep
            offer={selectedOffer}
            values={formValues}
            onChange={(values) => {
              setError(null)
              setFormValues(values)
            }}
            mintUrl={mintUrl}
            mintName={mintUrl ? getDisplayName(mintUrl) : null}
            mintIconUrl={mintUrl ? getIconUrl(mintUrl) ?? null : null}
            spendable={selectedBalance}
            onOpenMintSelect={() => setMintSheetOpen(true)}
            quoting={quoting}
            error={error}
            onQuote={(request) => void requestQuote(request)}
            onHelp={() => setIntroOpen(true)}
            onBack={() => {
              invalidatePendingQuote()
              setError(null)
              setStep('provider')
            }}
          />
          <MintSelectBottomSheet
            isOpen={mintSheetOpen}
            onClose={() => setMintSheetOpen(false)}
            onSelect={(url) => {
              setMintUrl(url)
              setMintSheetOpen(false)
            }}
            selectedMintUrl={mintUrl}
            mintUrls={mintUrls}
            getShortage={() => 0}
          />
        </>
      )}

      {step === 'confirm' && quote && (
        <>
          <ScreenHeader
            title={t('swapOut.confirm')}
            onBack={handleConfirmBack}
            rightAction={<SwapOutHelpButton onClick={() => setIntroOpen(true)} />}
          />
          <div className="flex-1 flex flex-col px-5 overflow-y-auto">
            <div className="flex flex-col gap-4 py-4">
              <section
                className="rounded-card border border-border bg-background-card px-4 py-3"
                data-testid="swap-out-confirm-recipient"
              >
                <h3 className="text-caption font-medium text-foreground-muted">
                  {t('swapOut.confirmGroup.recipient')}
                </h3>
                <p className="mt-2 text-label text-foreground-muted">{t('swapOut.destination')}</p>
                <GroupedAddress address={quote.destination} />
              </section>

              <div className="flex items-center justify-between gap-3" data-testid="swap-out-confirm-provider">
                <span className="text-label text-foreground-muted">{t('swapOut.providers.provider')}</span>
                <span className="flex items-center gap-2 min-w-0">
                  <ProviderMark identifier={quote.identifier} width={24} />
                  <span className="text-label font-medium font-mono text-foreground truncate">
                    {shortenIdentifier(quote.identifier)}
                  </span>
                </span>
              </div>

              <section className="flex flex-col gap-2 border-t border-border pt-3" data-testid="swap-out-confirm-amounts">
                <h3 className="text-caption font-medium text-foreground-muted">
                  {t('swapOut.confirmGroup.amount')}
                </h3>
                <Row label={t('swapOut.totalSent')} value={formatSats(quote.sendAmount)} strong />
                <Row label={t('swapOut.youReceive')} value={formatSats(quote.receiveAmount)} strong />
              </section>

              <section className="flex flex-col gap-1.5 border-t border-border pt-3" data-testid="swap-out-confirm-fees">
                <h3 className="text-caption font-medium text-foreground-muted">
                  {t('swapOut.confirmGroup.fees')}
                </h3>
                <Row label={t('swapOut.serviceFee')} value={formatSats(quote.serviceFee)} muted />
                <Row label={t('swapOut.networkFee')} value={formatSats(quote.networkFee)} muted />
                <Row label={t('swapOut.payoutFee')} value={formatSats(quote.sweepFee)} muted />
              </section>

              <div className="border-t border-border pt-3">
                <Row
                  label={t('swapOut.estimatedTime')}
                  value={t('swapOut.minutes', { count: quote.estimatedMinutes })}
                />
              </div>
            </div>
            <div
              className="rounded-card border border-border bg-foreground/[0.04] px-4 py-3 text-label text-foreground leading-relaxed"
              data-testid="swap-out-confirm-notice"
            >
              {t('swapOut.notice', { count: quote.estimatedMinutes })}
              <span className="mt-1 block font-medium" data-testid="swap-out-confirm-no-cancel">
                {t('swapOut.noCancel')}
              </span>
            </div>
            {!quoteExpired && (
              <CountdownTimer key={quote.quoteId} expiryMs={quote.expiresAt} onExpired={handleQuoteExpired}>
                {(remaining) => (
                  <span className="text-caption text-foreground-muted mt-3">
                    {t('swapOut.quoteExpires', { seconds: remaining })}
                  </span>
                )}
              </CountdownTimer>
            )}
            {error && (
              <span className="text-label text-accent-danger mt-2" data-testid="swap-out-error">
                {error}
              </span>
            )}
          </div>
          <div className="px-5 pb-app pt-3 flex flex-col gap-2">
            {(!quoteExpired || starting) && (
              <Button variant="primary" size="lg" loading={starting} disabled={starting || quoting} onClick={handleConfirm}>
                {t('swapOut.confirmPay')}
              </Button>
            )}
            <Button
              variant={quoteExpired && !starting ? 'primary' : 'ghost'}
              loading={quoting}
              disabled={starting || quoting}
              onClick={handleRequote}
            >
              {t('swapOut.requote')}
            </Button>
          </div>
        </>
      )}

      {step === 'progress' && livePayout && (
        <>
          <ScreenHeader title={swapOutStageLabel(livePayout.stage, t)} onBack={onClose} />
          <div className="flex-1 px-5 overflow-y-auto">
            <SwapOutProgressView
              payout={livePayout}
              onClose={() => {
                addToast({ type: 'info', message: t('swapOut.pendingTitle'), duration: 2000 })
                onClose()
              }}
            />
          </div>
        </>
      )}
      <SwapOutIntroSheet
        isOpen={introOpen}
        dontShowAgain={introSeen}
        onClose={() => {
          setIntroOpen(false)
          offerNotify()
        }}
        onDone={(dontShowAgain) => {
          setSwapOutIntroSeen(dontShowAgain)
          setIntroSeen(dontShowAgain)
          setIntroOpen(false)
          offerNotify()
        }}
      />
      <SwapOutNotifySheet
        isOpen={notifyOpen}
        saveSettings={saveSettings}
        onDone={() => {
          setSwapOutNotifySeen(true)
          setNotifyOpen(false)
        }}
      />
    </div>
  )
}

function Row({
  label,
  value,
  strong,
  mono,
  muted,
}: {
  label: string
  value: string
  strong?: boolean
  mono?: boolean
  muted?: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={muted ? 'text-caption text-foreground-muted' : 'text-label text-foreground-muted'}>
        {label}
      </span>
      <span
        className={[
          'text-right break-all',
          strong
            ? 'text-subtitle font-semibold text-foreground'
            : muted
              ? 'text-caption text-foreground-muted'
              : 'text-label font-medium text-foreground',
          mono ? 'font-mono' : '',
        ].join(' ')}
      >
        {value}
      </span>
    </div>
  )
}

export type { SwapOutView }
