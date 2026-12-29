/** Sends the messages a relation change calls for. */
export interface RelationMessenger {
  sendRequest(pubkey: string): Promise<void>
  sendAccept(pubkey: string): Promise<void>
  sendCard(pubkey: string): Promise<void>
}
