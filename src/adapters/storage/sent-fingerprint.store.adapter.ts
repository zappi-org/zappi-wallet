/** What a copy kept elsewhere (friends' cards, the mint backup) last held, so a change made just before the app closed is still sent next time. */
export class SentFingerprintStore {
  constructor(private readonly key: string) {}

  get(): string | null {
    try {
      return localStorage.getItem(this.key)
    } catch {
      return null
    }
  }

  set(value: string): void {
    try {
      localStorage.setItem(this.key, value)
    } catch {
      // Not kept: the next start sends once more, which only repeats a copy.
    }
  }

  clear(): void {
    try {
      localStorage.removeItem(this.key)
    } catch {
      // Storage is closed to us: a logout must still go on to erase the rest.
    }
  }
}

export const CARD_SENT_KEY = 'zappi-card-sent'
/** The friends my current card did not reach, with the card's fingerprint, so a restart sends it to them alone. */
export const CARD_MISSED_KEY = 'zappi-card-missed'
export const MINT_BACKUP_SENT_KEY = 'zappi-mint-backup-sent'
/** What my relay lists last sent held (the set of relays), so a change made while the app was closed is sent next start. */
export const RELAY_LIST_SENT_KEY = 'zappi-relay-list-sent'
/** Set once the public mint list (10019) was asked to be deleted. */
export const NUTZAP_INFO_RETIRED_KEY = 'zappi-nutzap-info-retired'
