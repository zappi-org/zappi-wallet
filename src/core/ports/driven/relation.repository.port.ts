import type { Relation, RelationState } from '@/core/domain/relation'

export interface RelationRepository {
  get(pubkey: string): Promise<Relation | null>
  list(): Promise<Relation[]>
  listByState(state: RelationState): Promise<Relation[]>
  /**
   * Reads one relation, lets `change` decide, and saves what it returns, all in one
   * read-write transaction, so two tabs cannot overwrite each other. `change` must be
   * synchronous. Returns its `result`; nothing is saved when it gives no `save`.
   */
  update<T>(
    pubkey: string,
    change: (current: Relation | null) => { save?: Relation; result: T },
  ): Promise<T>
}
