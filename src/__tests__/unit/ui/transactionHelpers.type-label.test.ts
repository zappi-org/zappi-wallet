import { describe, expect, it } from 'vitest'
import { getTypeLabel } from '@/ui/components/wallet/transactionHelpers'
import type { Transaction } from '@/core/domain/transaction'

const t = ((key: string) => key) as Parameters<typeof getTypeLabel>[1]
const tx = (protocol: string, intent?: string) => ({ protocol, intent }) as unknown as Transaction

describe('getTypeLabel', () => {
  it.each([
    ['bolt11', undefined, 'history.lightning'],
    ['onchain', undefined, 'history.onchain'],
    ['nut18', undefined, 'history.ecash'],
    ['cashu-token', 'nutzap', 'history.nutzap'],
    ['bolt11', 'swap', 'history.swap'],
  ])('%s/%s -> %s', (protocol, intent, key) => {
    expect(getTypeLabel(tx(protocol, intent), t)).toBe(key)
  })
})
