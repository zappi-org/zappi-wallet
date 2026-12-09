const STORAGE_ERROR_NAMES = new Set([
  'DatabaseClosedError',
  'UpgradeError',
  'OpenFailedError',
  'SchemaError',
  'QuotaExceededError',
  'InvalidStateError',
  'ConstraintError',
  'UnknownError',
  'DataError',
  'VersionError',
])

/** True when the first Coco init await failed (composition tags that error). */
export function isStorageInitFailure(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { storageInit?: unknown }).storageInit === true
}

/** True when the error chain contains a wallet-storage error name. */
export function isStorageError(error: unknown): boolean {
  const seen = new Set<unknown>()
  let current: unknown = error
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const e = current as { name?: unknown; inner?: unknown; cause?: unknown }
    if (typeof e.name === 'string' && STORAGE_ERROR_NAMES.has(e.name)) return true
    current = e.inner ?? e.cause
  }
  return false
}
