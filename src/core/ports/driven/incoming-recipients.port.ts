/**
 * Keys besides the wallet's own that gift wraps are written to, and who may write to them.
 * Both the live subscription and the recovery sync read this, so they listen to the same keys.
 */
export interface ExtraRecipient {
  pubkey: string
  /** Opens what was written to `pubkey`. */
  secret: string
  /** Everything but what a blocked sender wrote is taken (a key I stopped telling friends about). */
  unlessBlocked?: boolean
}

export interface IncomingRecipients {
  extra(): ExtraRecipient[]
  isBlocked(pubkey: string): Promise<boolean>
}
