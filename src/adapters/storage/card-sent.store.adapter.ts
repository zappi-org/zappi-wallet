const KEY = 'zappi-card-sent'

/** Which card content my friends were last sent, so a change made just before the app closed is still sent next time. */
export class CardSentStore {
  get(): string | null {
    try {
      return localStorage.getItem(KEY)
    } catch {
      return null
    }
  }

  set(value: string): void {
    try {
      localStorage.setItem(KEY, value)
    } catch {
      // Not kept: the next start sends once more, which only repeats a card.
    }
  }

  clear(): void {
    localStorage.removeItem(KEY)
  }
}
