/**
 * useRequestPayment — asks a friend to pay me, and turns every way it can fail into a sentence.
 * A second call while one is on its way is ignored, so a double tap sends one request.
 */

import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useServiceRegistry } from './use-service-registry'

export type RequestPaymentOutcome = { ok: true } | { ok: false; message: string }

const ERROR_KEYS = {
  'invalid-amount': 'contacts.request.error.invalidAmount',
  'invalid-mint': 'contacts.request.error.invalidMint',
  'not-friend': 'contacts.request.error.notFriend',
  'no-identity': 'contacts.request.error.noIdentity',
  'not-delivered': 'contacts.request.error.notDelivered',
} as const

export function useRequestPayment() {
  const { t } = useTranslation()
  const { friendPaymentRequester } = useServiceRegistry()
  const inFlight = useRef(false)
  const [busy, setBusy] = useState(false)

  const request = useCallback(
    async (friend: string, params: { amount: number; mintUrl: string; description?: string }): Promise<RequestPaymentOutcome> => {
      if (inFlight.current) return { ok: false, message: '' }
      inFlight.current = true
      setBusy(true)
      try {
        const result = await friendPaymentRequester.request(friend, params)
        return result.ok ? { ok: true } : { ok: false, message: t(ERROR_KEYS[result.error] ?? 'contacts.request.error.failed') }
      } catch {
        return { ok: false, message: t('contacts.request.error.failed') }
      } finally {
        inFlight.current = false
        setBusy(false)
      }
    },
    [friendPaymentRequester, t],
  )

  return { request, busy }
}
