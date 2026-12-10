import { describe, expect, it } from 'vitest'
import { routeValidatedInput } from '@/ui/utils/input-router'
import type { ValidatedData } from '@/core/domain/input-types'

const data = (type: string, extra: object = {}) => ({ type, ...extra }) as unknown as ValidatedData

describe('routeValidatedInput', () => {
  // The send UI for onchain does not exist yet, so it must not land in the send flow.
  it('onchain is unsupported (not the send flow) until the send UI exists', () => {
    expect(routeValidatedInput(data('onchain', { address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', network: 'mainnet' })))
      .toStrictEqual({ screen: 'unsupported', type: 'onchain' })
  })

  it.each(['bolt11', 'email-address', 'nostr-direct', 'lnurl-pay', 'cashu-request', 'my-wallet'])('%s still goes to the send flow', (type) => {
    const input = data(type)
    expect(routeValidatedInput(input)).toStrictEqual({ screen: 'send', validatedData: input })
  })

  it('other routes are unchanged', () => {
    const token = data('cashu-token')
    expect(routeValidatedInput(token)).toStrictEqual({ screen: 'receive-redeem', token })
    expect(routeValidatedInput(data('amount', { amount: 5 }))).toStrictEqual({ screen: 'amount-action', amount: 5 })
    expect(routeValidatedInput(data('lnurl-withdraw'))).toStrictEqual({ screen: 'unsupported', type: 'lnurl-withdraw' })
  })
})
