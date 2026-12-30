/**
 * PushWaker — wakes a friend's device when I have just sent them something, so they hear of it
 * without opening the app. Best effort: it never throws, and a friend who cannot be woken
 * (no push set up, no card) is simply not woken.
 */
export interface PushWaker {
  wake(params: {
    /** The friend, as their Nostr public key (64 hex). */
    recipientPubkey: string
    /** What I sent, in sats. The friend's device shows it if they allow content in notifications. */
    amountSats: number
  }): Promise<void>
}
