import { sat } from '@/core/domain/amount'
import { Ok, Err } from '@/core/domain/result'
import { UnknownError } from '@/core/errors/base'
import type { ServiceRegistry } from '@/core/ports/driving/service-registry'
import { createMockRegistry } from '@/__tests__/mocks'
import { ServiceProvider } from '@/ui/hooks/service-context'
import { useReclaim } from '@/ui/hooks/use-reclaim'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockBroadcastSync = vi.fn()

vi.mock('@/utils/cross-tab-sync', () => ({
  broadcastSync: (...args: unknown[]) => mockBroadcastSync(...args),
}))

describe('useReclaim', () => {
  let reclaimMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    reclaimMock = vi.fn()
    mockBroadcastSync.mockClear()
  })

  it('returns success with amount on successful reclaim', async () => {
    reclaimMock.mockResolvedValue(Ok({
      amount: { value: 500, unit: 'sat' },
      accountId: 'mint-1',
    }))
    const getByIdMock = vi.fn().mockResolvedValue({
      id: 'tx-1',
      amount: sat(500),
      accountId: 'mint-1',
      unit: 'sat',
    })
    const registry = createMockRegistry({ reclaim: { reclaim: reclaimMock }, transactionMgmt: { getById: getByIdMock } })

    const { result } = renderHook(() => useReclaim(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ServiceProvider registry={registry}>{children}</ServiceProvider>
      ),
    })

    const res = await act(() => result.current.reclaim('tx-1'))

    expect(res).toEqual({
      success: true,
      amount: { value: 500, unit: 'sat' },
      accountId: 'mint-1',
    })
    expect(reclaimMock).toHaveBeenCalledWith('tx-1')
    expect(mockBroadcastSync).toHaveBeenCalledWith('balance_changed')
  })

  it('returns error result when service not available', async () => {
    const { result } = renderHook(() => useReclaim(), {
      wrapper: ({ children }: { children: ReactNode }) => <ServiceProvider registry={null as unknown as ServiceRegistry}>{children}</ServiceProvider>,
    })

    const res = await act(() => result.current.reclaim('tx-1'))

    expect(res.success).toBe(false)
    expect(res.error).toBeDefined()
    expect(res.error?.code).toBe('SERVICE_NOT_READY')
  })

  it('returns error result when transaction not found', async () => {
    const getByIdMock = vi.fn().mockResolvedValue(null)
    const registry = createMockRegistry({ reclaim: { reclaim: reclaimMock }, transactionMgmt: { getById: getByIdMock } })

    const { result } = renderHook(() => useReclaim(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ServiceProvider registry={registry}>{children}</ServiceProvider>
      ),
    })

    const res = await act(() => result.current.reclaim('tx-1'))

    expect(res.success).toBe(false)
    expect(res.error).toBeDefined()
    expect(res.error?.code).toBe('TRANSACTION_NOT_FOUND')
  })

  it('returns error result when reclaim fails', async () => {
    reclaimMock.mockResolvedValue(Err(new UnknownError('Rollback failed')))
    const getByIdMock = vi.fn().mockResolvedValue({
      id: 'tx-1',
      accountId: 'mint-1',
      amount: sat(1000),
      unit: 'sat',
    })
    const registry = createMockRegistry({ reclaim: { reclaim: reclaimMock }, transactionMgmt: { getById: getByIdMock } })

    const { result } = renderHook(() => useReclaim(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ServiceProvider registry={registry}>{children}</ServiceProvider>
      ),
    })

    const res = await act(() => result.current.reclaim('tx-1'))

    expect(res.success).toBe(false)
    expect(res.error).toBeDefined()
    expect(res.error?.code).toBe('UNKNOWN')
    expect(res.accountId).toBe('mint-1')
  })
})
