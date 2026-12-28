/** Sends the messages a relation change calls for. */
export interface RelationMessenger {
  sendRequest(pubkey: string): Promise<void>
  sendAccept(pubkey: string): Promise<void>
  sendCard(pubkey: string): Promise<void>
  /** Asks a friend for their card, and gives mine so they have my current relays to answer to. */
  requestCard(pubkey: string): Promise<void>
}
