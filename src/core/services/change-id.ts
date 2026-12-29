/** A fresh random id (16 bytes as hex) that marks one change to a record, so two copies at the same version can be told apart. */
export function randomChangeId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}
