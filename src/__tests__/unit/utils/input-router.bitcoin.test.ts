import { describe, expect, it } from 'vitest'
import { routeValidatedInput } from '@/ui/utils/input-router'

describe('routeValidatedInput bitcoin address', () => {
  it('is not routed into Send: swap-out is opened from the More tab only', () => {
    expect(routeValidatedInput({ type: 'bitcoin-address', address: 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080' })).toEqual({
      screen: 'unsupported',
      type: 'bitcoin-address',
    })
  })
})
