import type { IncomingPaymentRequest, PaymentRequestStatus } from '@/core/domain/friend-payment-request'
import type { FriendPaymentRequestRepository } from '@/core/ports/driven/friend-payment-request.repository.port'
import { getDatabase } from './schema'

export class DexieFriendPaymentRequestRepository implements FriendPaymentRequestRepository {
  private get table() {
    return getDatabase().friendPaymentRequests
  }

  addIfNew(request: IncomingPaymentRequest): Promise<boolean> {
    return getDatabase().transaction('rw', this.table, async () => {
      if (await this.table.get(request.id)) return false
      await this.table.put(request)
      return true
    })
  }

  async get(id: string): Promise<IncomingPaymentRequest | null> {
    return (await this.table.get(id)) ?? null
  }

  async listByStatus(status: PaymentRequestStatus): Promise<IncomingPaymentRequest[]> {
    const rows = await this.table.where('status').equals(status).toArray()
    return rows.sort((a, b) => b.receivedAt - a.receivedAt)
  }

  settle(id: string, to: Exclude<PaymentRequestStatus, 'pending'>): Promise<boolean> {
    return getDatabase().transaction('rw', this.table, async () => {
      const held = await this.table.get(id)
      if (!held || held.status !== 'pending') return false
      await this.table.put({ ...held, status: to })
      return true
    })
  }

  reopen(id: string): Promise<boolean> {
    return getDatabase().transaction('rw', this.table, async () => {
      const held = await this.table.get(id)
      if (!held || held.status !== 'declined') return false
      await this.table.put({ ...held, status: 'pending' })
      return true
    })
  }
}
