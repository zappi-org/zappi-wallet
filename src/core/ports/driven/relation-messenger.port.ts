/** Sends the messages a relation change calls for. */
export interface RelationMessenger {
  /** `hints`: relays the other person's address named, used to look for their inbox relays this once. */
  sendRequest(pubkey: string, hints?: string[]): Promise<void>
  sendAccept(pubkey: string): Promise<void>
  sendCard(pubkey: string): Promise<void>
  /** Asks a friend for their card, and gives mine so they have my current relays to answer to. */
  requestCard(pubkey: string): Promise<void>
  /** Asks a friend to pay: `creq` is a payment request that pays me. */
  sendPaymentRequest(pubkey: string, creq: string): Promise<void>
}
