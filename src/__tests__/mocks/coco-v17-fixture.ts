import Dexie from 'dexie'

// Copied literally from the 1.0.1 package: db.version(17).stores({...}) in
// zappi-wallet/node_modules/@cashu/coco-indexeddb/dist/index.js (line ~358).
export const V17 = {
  coco_cashu_mints: '&mintUrl, name, updatedAt, trusted',
  coco_cashu_keysets: '&[mintUrl+id], mintUrl, id, updatedAt, unit',
  coco_cashu_counters: '&[mintUrl+keysetId]',
  coco_cashu_proofs:
    '&[mintUrl+secret], [mintUrl+state], [mintUrl+id+state], state, mintUrl, id, usedByOperationId, createdByOperationId',
  coco_cashu_mint_quotes: '&[mintUrl+quote], state, mintUrl',
  coco_cashu_melt_quotes: '&[mintUrl+quote], state, mintUrl',
  coco_cashu_history:
    '++id, mintUrl, type, createdAt, [mintUrl+quoteId+type], [mintUrl+operationId]',
  coco_cashu_keypairs: '&publicKey, createdAt, derivationIndex',
  coco_cashu_send_operations: '&id, state, mintUrl',
  coco_cashu_melt_operations: '&id, state, mintUrl, [mintUrl+quoteId]',
  coco_cashu_receive_operations: '&id, state, mintUrl',
  coco_cashu_auth_sessions: '&mintUrl',
  coco_cashu_mint_operations: '&id, state, mintUrl, [mintUrl+quoteId]',
}

/** Create a Dexie v17 database, run `seed` against it, then close it. */
export async function openRawV17(dbName: string, seed?: (raw: Dexie) => Promise<void>): Promise<void> {
  const raw = new Dexie(dbName)
  raw.version(17).stores(V17)
  await raw.open()
  await seed?.(raw)
  raw.close()
}

/** Open the on-disk database natively (no schema), read from it, and close it. */
export function openNative<T>(name: string, read: (db: IDBDatabase) => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name)
    req.onsuccess = () => {
      const db = req.result
      try {
        resolve(read(db))
      } catch (e) {
        reject(e)
      } finally {
        db.close()
      }
    }
    req.onerror = () => reject(req.error)
  })
}
