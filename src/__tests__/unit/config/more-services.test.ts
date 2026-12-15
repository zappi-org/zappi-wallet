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
  it('lists nothing until a service ships (the more screen looks like the old settings)', () => {
    expect(MORE_SERVICES).toEqual([])
    expect(getVisibleMoreServices()).toEqual([])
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
