import { describe, expect, it } from 'vitest'
import { SWAP_OUT_STEPS, swapOutStepStates } from '@/ui/utils/swap-out-labels'

const states = (...args: Parameters<typeof swapOutStepStates>) => {
  const result = swapOutStepStates(...args)
  return result && SWAP_OUT_STEPS.map((step) => result[step])
}

describe('swapOutStepStates', () => {
  it('has three steps: preparing, in progress, completed', () => {
    expect(SWAP_OUT_STEPS).toEqual(['preparing', 'inProgress', 'completed'])
  })

  it.each([
    ['paying', ['active', 'pending', 'pending']],
    ['funded', ['active', 'pending', 'pending']],
    ['sweeping', ['done', 'active', 'pending']],
    ['completed', ['done', 'done', 'done']],
  ] as const)('maps running stage %s', (stage, expected) => {
    expect(states(stage)).toEqual(expected)
  })

  it('keeps the sweep step active after the sweep is broadcast', () => {
    expect(states('sweeping', null, 'tx')).toEqual(['done', 'active', 'pending'])
  })

  it.each(['prepare_failed', 'interrupted_before_payment', 'payment_failed'])(
    'fails the first step for stopped payout with %s',
    (reason) => {
      expect(states('aborted', reason)).toEqual(['failed', 'pending', 'pending'])
      expect(states('refunded', reason, 'tx')).toEqual(['failed', 'pending', 'pending'])
    },
  )

  it.each(['expired', 'spent_by_provider', 'fee_too_high', 'too_close_to_locktime', null])(
    'fails the first step for %s before any sweep was broadcast',
    (reason) => {
      expect(states('aborted', reason)).toEqual(['failed', 'pending', 'pending'])
      expect(states('refunded', reason)).toEqual(['failed', 'pending', 'pending'])
    },
  )

  it.each(['expired', 'spent_by_provider', null])(
    'fails the in-progress step for %s once a sweep was broadcast',
    (reason) => {
      expect(states('aborted', reason, 'tx')).toEqual(['done', 'failed', 'pending'])
      expect(states('refunded', reason, 'tx')).toEqual(['done', 'failed', 'pending'])
    },
  )
})
