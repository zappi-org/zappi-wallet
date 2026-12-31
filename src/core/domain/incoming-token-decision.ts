/**
 * What to do with an ecash token a stranger or a friend sends me.
 *
 * Only a friend's token from a mint I trust is taken without asking. A token someone else
 * sends, or one from a mint I have not trusted, waits for my say. A blocked sender's token
 * is not kept at all.
 *
 * shortcut: a stranger who pays a request I have open also waits for my say (one tap on the
 * review step). A way to take that payment on its own needs a link to my request that the
 * sender cannot fake; the request id in the message does not give one.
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

export type ReviewReason = 'mint' | 'sender'

/** A friend's token waits only for the mint; anyone else's waits for the user, whatever the mint. */
export function reviewReason(sender: SenderClass): ReviewReason {
  return sender === 'friend' ? 'mint' : 'sender'
}

export function decideIncomingToken(input: {
  sender: SenderClass
  mintTrusted: boolean
}): IncomingTokenDecision {
  if (input.sender === 'blocked') return 'ignore'
  if (input.mintTrusted && input.sender === 'friend') return 'receive'
  return 'review'
}
