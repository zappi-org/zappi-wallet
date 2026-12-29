import { getDatabase } from './schema'
import type { ReceiveOffer } from '@/core/domain/receive-offer'
import type { ReceiveOfferRepository } from '@/core/ports/driven/receive-offer.repository.port'

export class DexieReceiveOfferRepository implements ReceiveOfferRepository {
  async save(offer: ReceiveOffer): Promise<void> {
    await getDatabase().receiveOffers.put(offer)
  }

  async getById(id: string): Promise<ReceiveOffer | null> {
    return (await getDatabase().receiveOffers.get(id)) ?? null
  }

  async findByRef(ref: string): Promise<ReceiveOffer | null> {
    return (await getDatabase().receiveOffers.where('ref').equals(ref).first()) ?? null
  }

  async listActive(accountId?: string): Promise<ReceiveOffer[]> {
    const rows = await getDatabase().receiveOffers.where('status').equals('active').toArray()
    return accountId ? rows.filter((o) => o.accountId === accountId) : rows
  }
}
