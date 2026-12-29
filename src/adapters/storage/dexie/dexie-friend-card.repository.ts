import type { ContactCard, StoredFriendCard } from '@/core/domain/contact-card'
import type { FriendCardRepository } from '@/core/ports/driven/friend-card.repository.port'
import { getDatabase } from './schema'

export class DexieFriendCardRepository implements FriendCardRepository {
  private get table() {
    return getDatabase().friendCards
  }

  async get(pubkey: string): Promise<StoredFriendCard | null> {
    return (await this.table.get(pubkey)) ?? null
  }

  async delete(pubkey: string): Promise<void> {
    await this.table.delete(pubkey)
  }

  saveIfNewer(pubkey: string, card: ContactCard, receivedAt: number): Promise<boolean> {
    return getDatabase().transaction('rw', this.table, async () => {
      const held = await this.table.get(pubkey)
      if (held && held.card.seq >= card.seq) return false
      await this.table.put({ pubkey, card, receivedAt })
      return true
    })
  }
}
