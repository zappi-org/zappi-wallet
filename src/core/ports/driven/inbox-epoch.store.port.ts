/**
 * Which of my receive keys is the current one: a number that starts at 0 and only goes up.
 * It is kept on the device and in the account backup, so a restore listens on the key my
 * friends were last told.
 */
export interface InboxEpochStore {
  get(): number
  set(epoch: number): void
}
