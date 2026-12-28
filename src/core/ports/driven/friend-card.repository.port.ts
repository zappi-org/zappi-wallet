import type { ContactCard, StoredFriendCard } from '@/core/domain/contact-card'

export interface FriendCardRepository {
  get(pubkey: string): Promise<StoredFriendCard | null>
  /** Forgets the card of someone who is no longer a friend. */
  delete(pubkey: string): Promise<void>
  /**
   * Saves `card` for `pubkey` unless a card with an equal or higher `seq` is already held,
   * in one read-write transaction so two tabs cannot overwrite each other. Returns whether it was saved.
   */
  saveIfNewer(pubkey: string, card: ContactCard, receivedAt: number): Promise<boolean>
}
