import { describe, expect, it } from 'vitest'
import { Bitcoin } from 'lucide-react'
import { getVisibleMoreServices, MORE_SERVICES, type MoreService } from '@/ui/config/more-services'
import { selectMoreBadgeCount } from '@/store/selectors'
import type { AppState } from '@/store'

const service = (id: string, enabled: boolean): MoreService => ({
  id,
  titleKey: 'nav.more',
  descKey: 'nav.more',
  Icon: Bitcoin,
  screen: 'send',
  enabled,
})

describe('more services registry', () => {
  it('ships the swap-out service, opening its own screen', () => {
    expect(MORE_SERVICES.map((s) => s.id)).toEqual(['swap-out'])
    expect(MORE_SERVICES[0]).toMatchObject({ screen: 'swap-out', enabled: true })
  })

  it('hides a service the runtime reports unavailable (swap-out is off without its env config)', () => {
    expect(getVisibleMoreServices(MORE_SERVICES, { 'swap-out': false })).toEqual([])
    expect(getVisibleMoreServices(MORE_SERVICES, { 'swap-out': true }).map((s) => s.id)).toEqual(['swap-out'])
    // no availability info = available (static flag decides)
    expect(getVisibleMoreServices(MORE_SERVICES).map((s) => s.id)).toEqual(['swap-out'])
  })

  it('shows only enabled services, in declared order', () => {
    const list = [service('a', true), service('b', false), service('c', true)]
    expect(getVisibleMoreServices(list).map((s) => s.id)).toEqual(['a', 'c'])
  })
})

describe('selectMoreBadgeCount', () => {
  it('is the unread support count today', () => {
    expect(selectMoreBadgeCount({ supportUnreadCount: 3 } as AppState)).toBe(3)
    expect(selectMoreBadgeCount({ supportUnreadCount: 0 } as AppState)).toBe(0)
  })
})
