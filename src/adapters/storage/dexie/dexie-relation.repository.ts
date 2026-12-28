import type { RelationRepository } from '@/core/ports/driven/relation.repository.port'
import type { Relation, RelationState } from '@/core/domain/relation'
import { getDatabase } from './schema'

export class DexieRelationRepository implements RelationRepository {
  private get table() {
    return getDatabase().relations
  }

  async get(pubkey: string): Promise<Relation | null> {
    return (await this.table.get(pubkey)) ?? null
  }

  list(): Promise<Relation[]> {
    return this.table.toArray()
  }

  listByState(state: RelationState): Promise<Relation[]> {
    return this.table.where('state').equals(state).toArray()
  }

  update<T>(
    pubkey: string,
    change: (current: Relation | null) => { save?: Relation; result: T },
  ): Promise<T> {
    // Read-write transactions on one table run one after another, in every tab.
    return getDatabase().transaction('rw', this.table, async () => {
      const { save, result } = change((await this.table.get(pubkey)) ?? null)
      if (save) await this.table.put(save)
      return result
    })
  }
}
