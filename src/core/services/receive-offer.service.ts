import type { ReceiveOffer } from '@/core/domain/receive-offer'
import {
  createReceiveOffer,
  matchesOffer,
  normalizeOfferDescription,
  retireReceiveOffer,
} from '@/core/domain/receive-offer'
import type { ReceiveOfferUseCase } from '@/core/ports/driving/receive-offer.usecase'
import type {
  ReceiveOfferIssuer,
  ReceiveOfferRepository,
} from '@/core/ports/driven/receive-offer.repository.port'

/**
 * Hands out reusable offers. Asking again for the same mint and description
 * returns the same offer instead of minting a duplicate.
 */
export class ReceiveOfferService implements ReceiveOfferUseCase {
  private inflight = new Map<string, Promise<ReceiveOffer>>()

  constructor(
    private readonly repo: ReceiveOfferRepository,
    private readonly issuer: ReceiveOfferIssuer,
    private readonly newId: () => string = () => crypto.randomUUID(),
    private readonly now: () => number = () => Date.now(),
  ) {}

  getOrCreate(accountId: string, description?: string | null): Promise<ReceiveOffer> {
    const key = `${accountId}\u0000${normalizeOfferDescription(description) ?? ''}`
    const pending = this.inflight.get(key)
    if (pending) return pending
    const run = this.resolve(accountId, description).finally(() => this.inflight.delete(key))
    this.inflight.set(key, run)
    return run
  }

  /** Always mint a fresh offer (the old one stays valid until retired). */
  async createNew(accountId: string, description?: string | null): Promise<ReceiveOffer> {
    const normalized = normalizeOfferDescription(description)
    const issued = await this.issuer.issue({ accountId, description: normalized })
    const offer = createReceiveOffer({
      id: this.newId(),
      kind: 'bolt12',
      accountId,
      encoded: issued.encoded,
      ref: issued.ref,
      createdAt: this.now(),
      ...(normalized ? { description: normalized } : {}),
    })
    await this.repo.save(offer)
    return offer
  }

  async retire(id: string): Promise<void> {
    const offer = await this.repo.getById(id)
    if (offer) await this.repo.save(retireReceiveOffer(offer))
  }

  private async resolve(accountId: string, description?: string | null): Promise<ReceiveOffer> {
    const existing = (await this.repo.listActive(accountId))
      .filter((o) => matchesOffer(o, accountId, description))
      .sort((a, b) => b.createdAt - a.createdAt)[0]
    return existing ?? this.createNew(accountId, description)
  }
}
