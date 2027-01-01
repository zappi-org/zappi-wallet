import type { TFunction } from 'i18next'
import type { PendingIncomingReview } from '@/core/types'
import { isSameMintUrl } from '@/core/domain/mint-url'
import { translateError } from '@/ui/utils/error-i18n'

export interface ReceiveWaitingTokenDeps {
  review: PendingIncomingReview
  mints: string[]
  addToast: (toast: { type: 'error' | 'info'; message: string; duration?: number }) => void
  t: TFunction
  onAddTrustedMint: (mintUrl: string) => Promise<boolean>
  onReceiveToken: (token: string) => Promise<{ success: boolean; transactionId?: string; error?: unknown }>
  onResolve: (params: { review: PendingIncomingReview; transactionId?: string }) => Promise<void>
}

/**
 * Receives a waiting token (adding its mint first when it is new) and closes its review. A failure is
 * shown as a toast and thrown, so the caller can stay where it is; a receive that worked but could not
 * be written down says so and counts as done.
 */
export async function receiveWaitingToken({ review, mints, addToast, t, onAddTrustedMint, onReceiveToken, onResolve }: ReceiveWaitingTokenDeps): Promise<void> {
  const mintUrl = review.token.mintUrl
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
    addToast({ type: 'error', message: translateError(error, t) })
    throw error
  }
}
