import { describe, expect, it } from 'vitest'
import { swapOutReopenBy } from '@/ui/utils/swap-out-labels'

const BLOCK_MS = 600_000
const SAFETY_BLOCKS = 30

describe('swapOutReopenBy', () => {
  it('is the lockup deadline minus the blocks the app refuses to sweep inside', () => {
    const estimatedAt = 1_800_000_000_000
    expect(swapOutReopenBy({ blockHeight: 300, estimatedAt })).toBe(
      estimatedAt - SAFETY_BLOCKS * BLOCK_MS,
    )
  })
})

import { SWAP_OUT_URGENT_MS, swapOutIsUrgent } from '@/ui/utils/swap-out-labels'

describe('swapOutIsUrgent', () => {
  const deadline = (estimatedAt: number) => ({ blockHeight: 300, estimatedAt })
  const reopenBy = (estimatedAt: number) => estimatedAt - 30 * 600_000
  const at = 1_800_000_000_000

  it('is calm while the reopen-by time is further away than the threshold', () => {
    const estimatedAt = at + SWAP_OUT_URGENT_MS + 30 * 600_000 + 1
    expect(reopenBy(estimatedAt) - at).toBeGreaterThan(SWAP_OUT_URGENT_MS)
    expect(swapOutIsUrgent(deadline(estimatedAt), at)).toBe(false)
  })

  it('turns urgent once the reopen-by time is within the threshold', () => {
    const estimatedAt = at + SWAP_OUT_URGENT_MS + 30 * 600_000
    expect(swapOutIsUrgent(deadline(estimatedAt), at)).toBe(true)
  })

  it('stays urgent after the reopen-by time has passed', () => {
    expect(swapOutIsUrgent(deadline(at), at)).toBe(true)
  })
})

import { pickSwapOutChipPayout } from '@/ui/utils/swap-out-labels'
import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'

function payout(patch: Partial<SwapOutView>): SwapOutView {
  return {
    id: 'p',
    mintUrl: 'https://mint.example.com',
    offerId: null,
    identifier: null,
    destination: 'bc1q',
    sendAmount: 1,
    receiveAmount: 1,
    stage: 'funded',
    phase: 'in_transit',
    payoutTxId: null,
    fundingTxId: null,
    fundingConfirmations: null,
    fundingTarget: null,
    dispatchedAt: null,
    failureReason: null,
    hasOpenPayments: false,
    deadline: { blockHeight: 1, estimatedAt: 5_000 },
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  }
}

describe('pickSwapOutChipPayout', () => {
  it('is null when nothing is in flight', () => {
    expect(pickSwapOutChipPayout([])).toBeNull()
    expect(
      pickSwapOutChipPayout([
        payout({ id: 'b', stage: 'completed', payoutTxId: 'tx' }),
        payout({ id: 'c', stage: 'aborted', failureReason: 'payment_failed' }),
      ]),
    ).toBeNull()
  })

  it.each(['paying', 'funded', 'sweeping'] as const)('keeps the chip up while %s', (stage) => {
    expect(pickSwapOutChipPayout([payout({ id: 'a', stage })])?.id).toBe('a')
    // Even once the sweep is broadcast and only the chain is working.
    expect(pickSwapOutChipPayout([payout({ id: 'a', stage, payoutTxId: 'tx' })])?.id).toBe('a')
  })

  it('picks the payout with the nearest deadline among those needing the app', () => {
    const picked = pickSwapOutChipPayout([
      payout({ id: 'late', deadline: { blockHeight: 1, estimatedAt: 9_000 } }),
      payout({ id: 'done', stage: 'completed', payoutTxId: 'tx', deadline: { blockHeight: 1, estimatedAt: 1_000 } }),
      payout({ id: 'soon', stage: 'paying', deadline: { blockHeight: 1, estimatedAt: 3_000 } }),
    ])
    expect(picked?.id).toBe('soon')
  })
})

describe('home chip across the four steps', () => {
  const now = 1_800_000_000_000
  const steps = [
    ['1 pay provider', { stage: 'paying' }],
    ['2 provider lockup', { stage: 'funded' }],
    ['3 sweep, not yet broadcast', { stage: 'sweeping' }],
    ['3 sweep, broadcast and confirming', { stage: 'sweeping', payoutTxId: 'tx' }],
    ['4 complete, unacknowledged', { stage: 'completed', payoutTxId: 'tx', updatedAt: now }],
  ] as const
  it.each(steps)('shows a chip at step %s', (_name, patch) => {
    expect(pickSwapOutChipPayout([payout({ id: 'a', ...patch })], new Set(), now)?.id).toBe('a')
  })
  it('drops the completed chip only once acknowledged', () => {
    const done = payout({ id: 'a', stage: 'completed', payoutTxId: 'tx', updatedAt: now })
    expect(pickSwapOutChipPayout([done], new Set(['a']), now)).toBeNull()
  })
})

describe('pickSwapOutChipPayout with finished payouts', () => {
  const now = 1_800_000_000_000
  const done = (id: string, patch: Partial<SwapOutView> = {}) =>
    payout({ id, stage: 'completed', payoutTxId: 'tx', updatedAt: now - 1_000, ...patch })

  it('offers a finished payout once, until it is acknowledged', () => {
    expect(pickSwapOutChipPayout([done('a')], new Set(), now)?.id).toBe('a')
    expect(pickSwapOutChipPayout([done('a')], new Set(['a']), now)).toBeNull()
  })

  it('prefers a payout still needing the app over a finished one', () => {
    const picked = pickSwapOutChipPayout([done('a'), payout({ id: 'live', stage: 'funded' })], new Set(), now)
    expect(picked?.id).toBe('live')
  })

  it('takes the most recently finished one first', () => {
    const picked = pickSwapOutChipPayout(
      [done('old', { updatedAt: now - 5_000 }), done('new', { updatedAt: now - 1_000 })],
      new Set(),
      now,
    )
    expect(picked?.id).toBe('new')
  })

  it('ignores payouts that finished more than a week ago', () => {
    const stale = done('stale', { updatedAt: now - 8 * 86_400_000 })
    expect(pickSwapOutChipPayout([stale], new Set(), now)).toBeNull()
  })

  it('offers refunded and aborted payouts too', () => {
    expect(pickSwapOutChipPayout([payout({ id: 'r', stage: 'refunded', updatedAt: now })], new Set(), now)?.id).toBe('r')
    expect(pickSwapOutChipPayout([payout({ id: 'x', stage: 'aborted', updatedAt: now })], new Set(), now)?.id).toBe('x')
  })
})


import { shortTxId, swapOutWaitingHint } from '@/ui/utils/swap-out-labels'
import type { TFunction } from 'i18next'

describe('swapOutWaitingHint', () => {
  const t = ((key: string, options?: Record<string, unknown>) =>
    options ? `${key}|${JSON.stringify(options)}` : key) as unknown as TFunction
  const view = (patch: Partial<Parameters<typeof swapOutWaitingHint>[0]>) => ({
    stage: 'paying' as const,
    failureReason: null,
    payoutTxId: null,
    ...patch,
  })

  it('tells sending the payment from waiting for the provider to fund', () => {
    expect(swapOutWaitingHint(view({ dispatchedAt: null }), t)).toEqual({
      short: 'swapOut.hint.paying.short',
      long: 'swapOut.hint.paying.long',
    })
    expect(swapOutWaitingHint(view({ dispatchedAt: 5 }), t)?.short).toBe('swapOut.hint.payingSent.short')
    // records from before the field existed read as "sending"
    expect(swapOutWaitingHint(view({}), t)?.short).toBe('swapOut.hint.paying.short')
  })

  it('shows the funding confirmation count, then that it is ready to send', () => {
    const funded = view({ stage: 'funded', fundingTxId: 'tx', fundingConfirmations: 0 })
    expect(swapOutWaitingHint(funded, t)?.short).toBe('swapOut.hint.lockup.short|{"confirmed":0,"required":1}')
    expect(swapOutWaitingHint(view({ stage: 'funded' }), t)?.short).toBe(
      'swapOut.hint.lockup.short|{"confirmed":0,"required":1}',
    )
    expect(swapOutWaitingHint({ ...funded, fundingConfirmations: 1 }, t)?.short).toBe(
      'swapOut.hint.lockupConfirmed.short',
    )
  })

  it('tells building the sweep from waiting for it to be mined', () => {
    expect(swapOutWaitingHint(view({ stage: 'sweeping' }), t)?.short).toBe('swapOut.hint.sweeping.short')
    expect(swapOutWaitingHint(view({ stage: 'sweeping', payoutTxId: 'tx' }), t)?.short).toBe(
      'swapOut.hint.confirming.short',
    )
  })

  it('explains why a funded payout is held back', () => {
    const held = (failureReason: string) =>
      view({ stage: 'funded', failureReason, fundingTxId: 'tx', fundingConfirmations: 1 })
    expect(swapOutWaitingHint(held('fee_too_high'), t)?.long).toBe('swapOut.hint.feeHigh.long')
    expect(swapOutWaitingHint(held('too_close_to_locktime'), t)?.short).toBe('swapOut.hint.nearDeadline.short')
  })

  it('says nothing once the payout has ended', () => {
    expect(swapOutWaitingHint(view({ stage: 'completed', payoutTxId: 'tx' }), t)).toBeNull()
    expect(swapOutWaitingHint(view({ stage: 'refunded', failureReason: 'expired' }), t)).toBeNull()
    expect(swapOutWaitingHint(view({ stage: 'aborted', failureReason: 'payment_failed' }), t)).toBeNull()
  })
})

describe('shortTxId', () => {
  it('keeps the ends of a transaction id', () => {
    expect(shortTxId('5c1d0e7a9b3f24681a0c5e7d9f1b3a5c7e9d1f3b5a7c9e1d3f5b7a9c1e3d5f70')).toBe('5c1d0e…3d5f70')
  })
})
