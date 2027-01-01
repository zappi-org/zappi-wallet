import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'

const request = vi.fn()
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
const registry = { friendPaymentRequester: { request } }
vi.mock('@/ui/hooks/use-service-registry', () => ({ useServiceRegistry: () => registry }))

import { useRequestPayment } from '@/ui/hooks/use-request-payment'

const call = async (result: { current: ReturnType<typeof useRequestPayment> }, p: { amount: number; mintUrl: string }) => {
  let out: unknown
  await act(async () => { out = await result.current.request('pk', p) })
  return out
}
const params = { amount: 100, mintUrl: 'https://m' }

describe('useRequestPayment', () => {
  beforeEach(() => { request.mockReset() })

  it('passes the request on and reports success', async () => {
    request.mockResolvedValue({ ok: true, value: { requestId: 'r' } })
    const { result } = renderHook(() => useRequestPayment())
    expect(await call(result, params)).toEqual({ ok: true })
    expect(request).toHaveBeenCalledWith('pk', params)
  })

  it.each([
    ['invalid-amount', 'contacts.request.error.invalidAmount'],
    ['invalid-mint', 'contacts.request.error.invalidMint'],
    ['not-friend', 'contacts.request.error.notFriend'],
    ['no-identity', 'contacts.request.error.noIdentity'],
    ['not-delivered', 'contacts.request.error.notDelivered'],
  ])('says what %s means', async (error, message) => {
    request.mockResolvedValue({ ok: false, error })
    const { result } = renderHook(() => useRequestPayment())
    expect(await call(result, params)).toEqual({ ok: false, message })
  })

  it('a request that throws is a failure with a message, not an unhandled error', async () => {
    request.mockRejectedValue(new Error('boom'))
    const { result } = renderHook(() => useRequestPayment())
    expect(await call(result, params)).toEqual({ ok: false, message: 'contacts.request.error.failed' })
    expect(result.current.busy).toBe(false)
  })

  it('a second call while one is on its way sends nothing', async () => {
    let finish!: (v: unknown) => void
    request.mockReturnValue(new Promise((r) => { finish = r }))
    const { result } = renderHook(() => useRequestPayment())
    let first!: Promise<unknown>
    act(() => { first = result.current.request('pk', params) })
    expect(result.current.busy).toBe(true)
    await expect(result.current.request('pk', params)).resolves.toEqual({ ok: false, message: '' })
    await act(async () => { finish({ ok: true, value: { requestId: 'r' } }); await first })
    expect(request).toHaveBeenCalledTimes(1)
    expect(result.current.busy).toBe(false)
  })
})
