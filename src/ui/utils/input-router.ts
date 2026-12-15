/**
 * Universal input router — maps validated input to the screen that owns it.
 *
 * Used by any scanner/paste surface (Home send, Token register, scanner modal)
 * so a pasted/scanned value always lands on the right flow regardless of
 * where it was entered.
 */

import type { ValidatedCashuToken, ValidatedData } from '@/core/domain/input-types'

export type InputRouteTarget =
  | { screen: 'send'; validatedData: ValidatedData }
  // The VALIDATED token, not its string: handing the receive flow a bare string
  // makes it re-open the direct-receive sheet (camera and all) just to parse
  // what was already parsed here, and close it again a frame later.
  | { screen: 'receive-redeem'; token: ValidatedCashuToken }
  | { screen: 'amount-action'; amount: number }
  | { screen: 'unsupported'; type: ValidatedData['type'] }

export function routeValidatedInput(data: ValidatedData): InputRouteTarget {
  switch (data.type) {
    case 'bolt11':
    case 'email-address':
    case 'nostr-direct':
    case 'lnurl-pay':
    case 'cashu-request':
    case 'my-wallet':
      return { screen: 'send', validatedData: data }
    case 'onchain':
      // No onchain send UI yet: never open a flow that cannot complete.
      return { screen: 'unsupported', type: 'onchain' }
    case 'cashu-token':
      return { screen: 'receive-redeem', token: data }
    case 'amount':
      return { screen: 'amount-action', amount: data.amount }
    case 'lnurl-withdraw':
      return { screen: 'unsupported', type: 'lnurl-withdraw' }
  }
}
