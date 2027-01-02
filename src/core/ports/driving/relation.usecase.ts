import type {
  InvalidTransition,
  Relation,
  RelationAction,
  RelationMessage,
} from '@/core/domain/relation'
import type { Result } from '@/core/domain/result'

/** What a change did: the stored relation, and whether the message it called for went out. */
export interface RelationApplied {
  relation: Relation
  /** False when a message had to be sent and sending failed. The change itself is kept. */
  delivered: boolean
  /** Why it did not go out, when the reason is that nobody knows where to send to. */
  failure?: 'no-relays'
}

export interface RelationUseCase {
  get(pubkey: string): Promise<Relation | null>
  list(): Promise<Relation[]>
  /** Friend requests waiting for an answer, oldest first. */
  listIncoming(): Promise<Relation[]>
  /** The user acts on a relation. Fails when the action does not fit the current state. */
  act(
    pubkey: string,
    action: Exclude<RelationAction, 'expire'>,
    /** Relays the person's address named; used once, to find where to send the request, and not kept. */
    hints?: string[],
  ): Promise<Result<RelationApplied, InvalidTransition>>
  /** The other party's message arrived. `createdAt` is the message's own time in ms. */
  receive(pubkey: string, message: RelationMessage, createdAt: number): Promise<RelationApplied>
  /** Ends requests nobody answered. Returns how many ended. */
  expireStaleRequests(): Promise<number>
  /**
   * Asks each friend whose card I do not hold for it, once per run of the app. A restored device
   * has its friends from the backup but none of their cards. Returns how many were asked.
   */
  requestMissingCards(): Promise<number>
  /**
   * Sends my current card to each friend, for when my mints or relays changed and what they hold
   * is out of date. With `only`, just those friends: the ones an earlier try missed.
   * Returns how many were sent and which friends could not be reached.
   */
  sendCardToFriends(only?: string[]): Promise<{ sent: number; missed: string[] }>
}
