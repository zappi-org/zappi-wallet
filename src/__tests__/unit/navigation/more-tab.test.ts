import { describe, expect, it } from 'vitest'
import { PAYLOAD_DEPENDENT_PARENT, SCREEN_TO_ACTIVITY, SCREEN_TO_TAB, TAB_SCREENS } from '@/ui/navigation/types'
import { pickerTabIds } from '@/ui/components/layout/TabToolbar/styles'

describe('more tab', () => {
  it('is the third tab and owns the "more" screen', () => {
    expect(pickerTabIds).toEqual(['wallet', 'contacts', 'more'])
    expect(TAB_SCREENS.more).toBe('more')
    expect(SCREEN_TO_TAB.more).toBe('more')
    expect(SCREEN_TO_ACTIVITY.more).toBe('More')
  })

  it('keeps the legacy "settings" screen registered as a redirect stub, not a tab', () => {
    // Restored sessions replay activity names: Settings must stay registered or a stale
    // history entry crash-loops. It is NOT a tab, so it never highlights one.
    expect(SCREEN_TO_ACTIVITY.settings).toBe('Settings')
    expect(SCREEN_TO_TAB.settings).toBeUndefined()
    expect(Object.keys(TAB_SCREENS)).not.toContain('settings')
  })

  it('registers the swap-out service screen (not a tab)', () => {
    expect(SCREEN_TO_ACTIVITY['swap-out']).toBe('SwapOut')
    expect(SCREEN_TO_TAB['swap-out']).toBeUndefined()
  })

  it('has one tab screen per tab id', () => {
    expect(Object.keys(TAB_SCREENS).sort()).toEqual([...pickerTabIds].sort())
    expect(PAYLOAD_DEPENDENT_PARENT.settings).toBeUndefined()
  })
})
