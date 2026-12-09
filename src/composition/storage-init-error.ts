/** Tag a failure from the first Coco init await as a wallet-storage failure. */
export function tagStorageInitError(error: unknown): Error & { storageInit: true } {
  const wrapped = new Error('wallet storage initialisation failed', { cause: error }) as Error & {
    storageInit: true
  }
  wrapped.storageInit = true
  return wrapped
}
