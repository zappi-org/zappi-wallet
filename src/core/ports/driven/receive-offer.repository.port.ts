import type { ReceiveOffer } from '@/core/domain/receive-offer'

export interface ReceiveOfferRepository {
  save(offer: ReceiveOffer): Promise<void>
  getById(id: string): Promise<ReceiveOffer | null>
  findByRef(ref: string): Promise<ReceiveOffer | null>
  listActive(accountId?: string): Promise<ReceiveOffer[]>
}

/** Mints a new reusable offer. The adapter decides how (protocol, SDK). */
export interface ReceiveOfferIssuer {
  issue(params: { accountId: string; description?: string }): Promise<{
    encoded: string
    ref: string
  }>
}
