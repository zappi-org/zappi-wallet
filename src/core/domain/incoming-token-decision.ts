/**
 * What to do with an ecash token a stranger or a friend sends me.
 *
 * A token from a mint I trust is taken without asking when a friend sends it, or when it pays
 * a request I opened and still have open: the payer got the request id from me, and it cannot
 * be guessed. Any other token, or one from a mint I have not trusted, waits for my say. A
 * blocked sender's token is not kept at all, whatever it pays.
 */

import type { Relation } from './relation'

export type SenderClass = 'friend' | 'blocked' | 'stranger'

/** A stranger is anyone who is neither a friend nor blocked, including a request still open. */
export function classifySender(relation: Pick<Relation, 'state'> | null): SenderClass {
  if (relation?.state === 'friend') return 'friend'
  if (relation?.state === 'blocked') return 'blocked'
  return 'stranger'
}

export type IncomingTokenDecision = 'ignore' | 'receive' | 'review'

export function decideIncomingToken(input: {
  sender: SenderClass
  mintTrusted: boolean
  /** The message itself names a request of mine that is still open. */
  paysOpenRequest: boolean
}): IncomingTokenDecision {
  if (input.sender === 'blocked') return 'ignore'
  if (input.mintTrusted && (input.sender === 'friend' || input.paysOpenRequest)) return 'receive'
  return 'review'
}
