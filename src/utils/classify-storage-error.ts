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

/** Classify a wallet-storage failure by error name, walking inner/cause. */
export function classifyStorageError(error: unknown): 'newer-version' | 'upgrade-failed' | null {
  const seen = new Set<unknown>()
  let current: unknown = error
  let sawVersionError = false
  let sawStorageError = false
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const e = current as { name?: unknown; inner?: unknown; cause?: unknown }
    if (e.name === 'VersionError') sawVersionError = true
    else if (typeof e.name === 'string' && STORAGE_ERROR_NAMES.has(e.name)) sawStorageError = true
    current = e.inner ?? e.cause
  }
  if (sawVersionError) return 'newer-version'
  return sawStorageError ? 'upgrade-failed' : null
}
