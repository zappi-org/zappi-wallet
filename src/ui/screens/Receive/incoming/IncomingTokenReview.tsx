import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store'
import type { PendingIncomingReview } from '@/core/types'
import { toNumber } from '@/core/domain/amount'
import { isSameMintUrl } from '@/core/domain/mint-url'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { useMintMetadata } from '@/ui/hooks/use-mint-metadata'
import { useFormatFiat, useFormatSats } from '@/utils/format'
import { translateError } from '@/ui/utils/error-i18n'
import { IncomingTokenSheet } from './IncomingTokenSheet'

export interface IncomingTokenReviewProps {
  review: PendingIncomingReview | null
  /** Redeems the token. Resolves with the outcome the receive handlers give. */
  onReceiveToken: (token: string) => Promise<{ success: boolean; transactionId?: string; error?: unknown }>
  onAddTrustedMint: (mintUrl: string) => Promise<boolean>
  /** Marks the review received and takes it off the queue. */
  onResolve: (params: { review: PendingIncomingReview; transactionId?: string }) => Promise<void>
  /** Marks the review deleted and takes it off the queue. */
  onDelete: (review: PendingIncomingReview, opts?: { quiet?: boolean }) => Promise<void>
  /** The review is settled or put aside: the next one may come up. */
  onDone: () => void
  /** The sheet was closed with the token still waiting: it must not come straight back up. */
  onDismiss: (review: PendingIncomingReview) => void
}

/**
 * The sheet for the token waiting for the user's say, with what it needs from the app.
 * The token stays queued until the user acts; closing the sheet changes nothing.
 */
export function IncomingTokenReview(props: IncomingTokenReviewProps) {
  const { review, onReceiveToken, onAddTrustedMint, onResolve, onDelete, onDone, onDismiss } = props
  const { t } = useTranslation()
  const registry = useServiceRegistry()
  const addToast = useAppStore((s) => s.addToast)
  const mints = useAppStore((s) => s.settings.mints)
  const waiting = useAppStore((s) => s.pendingIncomingReviews)
  const formatSats = useFormatSats()
  const formatFiat = useFormatFiat()
  const mintUrl = review?.token.mintUrl ?? ''
  const { getDisplayName } = useMintMetadata(mintUrl ? [mintUrl] : [])

  if (!review) return null

  const amount = toNumber(review.token.amount)
  const others = waiting.filter(
    (r) => r.externalId !== review.externalId && !!r.senderPubkey && r.senderPubkey === review.senderPubkey,
  )
  const fail = (error: unknown): never => {
    addToast({ type: 'error', message: translateError(error, t) })
    throw error
  }

  const receive = async () => {
    try {
      if (!mints.some((m) => isSameMintUrl(m, mintUrl))) {
        if (!(await onAddTrustedMint(mintUrl))) throw new Error('add_trust_failed')
      }
      const result = await onReceiveToken(review.token.token)
      if (!result.success) throw result.error ?? new Error('redeem_failed')
      try {
        await onResolve({ review, transactionId: result.transactionId })
      } catch {
        // The money is in: a retry could only say "already spent", so tell the user and finish.
        addToast({ type: 'info', message: t('incomingToken.receivedNotClosed'), duration: 5000 })
      }
    } catch (error) {
      return fail(error)
    }
    onDone()
  }

  const hold = async () => {
    try {
      await registry.incomingReviewQueue.hold(review.externalId)
    } catch (error) {
      return fail(error)
    }
    onDone()
  }

  const remove = async () => {
    try {
      await onDelete(review)
    } catch (error) {
      return fail(error)
    }
    onDone()
  }

  const block = async (deleteWaiting: boolean) => {
    // Blocking someone is the only reason to delete here: never delete without it.
    if (!review.senderPubkey) return
    try {
      // A retry after a failed delete finds them blocked already; that is as good as done.
      const already = (await registry.relation.get(review.senderPubkey))?.state === 'blocked'
      if (!already) {
        const blocked = await registry.relation.act(review.senderPubkey, 'block')
        if (!blocked.ok) throw new Error('block_failed')
      }
      // Quiet: the sheet stays on this review until the end, so the app cannot open the next one mid-loop.
      if (deleteWaiting) {
        for (const other of others) await onDelete(other, { quiet: true })
      }
      await onDelete(review, { quiet: true })
    } catch (error) {
      return fail(error)
    }
    onDone()
  }

  return (
    <IncomingTokenSheet
      isOpen
      amount={formatSats(amount)}
      fiat={formatFiat(amount) ?? undefined}
      senderNpub={review.senderPubkey ? registry.crypto.encodeNpub(review.senderPubkey) : ''}
      mintName={getDisplayName(mintUrl)}
      mintKnown={mints.some((m) => isSameMintUrl(m, mintUrl))}
      memo={review.token.memo}
      otherWaiting={{
        count: others.length,
        amount: formatSats(others.reduce((sum, r) => sum + toNumber(r.token.amount), 0)),
      }}
      onReceive={receive}
      onHold={hold}
      onDelete={remove}
      canBlock={!!review.senderPubkey}
      onBlock={block}
      onClose={() => onDismiss(review)}
    />
  )
}
