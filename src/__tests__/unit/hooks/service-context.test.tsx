import { describe, it, expect, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { ServiceProvider } from '@/ui/hooks/service-context'
import { useServiceRegistry } from '@/ui/hooks/use-service-registry'
import { createMockRegistry } from '@/__tests__/mocks'
import type { ReactNode } from 'react'

describe('ServiceContext', () => {
  it('should provide ServiceRegistry to children', () => {
    const mockRegistry = createMockRegistry()

    const wrapper = ({ children }: { children: ReactNode }) => (
      <ServiceProvider registry={mockRegistry}>{children}</ServiceProvider>
    )

    const { result } = renderHook(() => useServiceRegistry(), { wrapper })

    expect(result.current).toBe(mockRegistry)
    expect(result.current.payment).toBe(mockRegistry.payment)
    expect(result.current.balance).toBe(mockRegistry.balance)
    expect(result.current.swap).toBe(mockRegistry.swap)
    expect(result.current.contact).toBe(mockRegistry.contact)
    expect(result.current.eventBus).toBe(mockRegistry.eventBus)
  })

  it('should throw when used outside ServiceProvider', () => {
    // Suppress expected console.error from React
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(() => {
      renderHook(() => useServiceRegistry())
    }).toThrow('useServiceRegistry must be used within ServiceProvider')

    spy.mockRestore()
  })
})
