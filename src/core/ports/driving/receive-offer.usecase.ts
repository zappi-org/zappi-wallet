import type { ReceiveOffer } from '@/core/domain/receive-offer'

/** Reusable offers: handed out repeatedly, never fulfilled, no expiry. */
export interface ReceiveOfferUseCase {
  /** The active offer for this mint and description, minting one if none exists. */
  getOrCreate(accountId: string, description?: string | null): Promise<ReceiveOffer>
  /** Always mint a fresh offer; older ones stay valid until retired. */
  createNew(accountId: string, description?: string | null): Promise<ReceiveOffer>
  retire(id: string): Promise<void>
}
