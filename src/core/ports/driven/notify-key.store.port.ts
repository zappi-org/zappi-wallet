/**
 * The secret key friends' push text is sealed to, kept on this device only: it is made when I choose to see
 * content and is gone when I stop, so it is not in the account backup and not made from the seed.
 */
export interface NotifyKeyStore {
  get(): string | null
  set(secretHex: string): void
  clear(): void
}
