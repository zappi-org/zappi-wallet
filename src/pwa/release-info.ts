/**
 * release-info — lets the running (old) client learn whether the NEW build is
 * flagged "risky" before it applies the waiting service worker.
 *
 * Each build publishes `/release-info.json` (never precached, never cached by
 * HTTP). The pure builders here are shared with vite.config.ts; the fetch side
 * is fail-open: any error means "not risky" and the update applies normally.
 *
 * Keep this file free of app imports — vite.config.ts loads it in Node.
 */

export interface ReleaseInfo {
  version: string
  risky: boolean
  id: string
}

/** Shape of the committed `release-flags.json`: `{ "0.6.0": { "risky": true } }`. */
export type ReleaseFlags = Record<string, { risky?: boolean } | undefined>

export const RELEASE_INFO_PATH = '/release-info.json'
const FETCH_TIMEOUT_MS = 4000

/** Build-time: derive the published file content from package version + flags. */
export function buildReleaseInfo(version: string, flags: unknown): ReleaseInfo {
  const entry = flags && typeof flags === 'object' ? (flags as ReleaseFlags)[version] : undefined
  return { version, risky: entry?.risky === true, id: version }
}

interface ParsedVersion {
  core: number[]
  pre: string[]
}

function parseVersion(raw: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(raw.trim())
  if (!match) return null
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split('.') : [],
  }
}

function comparePre(a: string[], b: string[]): number {
  // A release (no prerelease) is newer than any prerelease of the same core.
  if (a.length === 0 && b.length === 0) return 0
  if (a.length === 0) return 1
  if (b.length === 0) return -1
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i]
    const y = b[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const xNum = /^\d+$/.test(x)
    const yNum = /^\d+$/.test(y)
    if (xNum && yNum) {
      if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1
    } else if (xNum !== yNum) {
      return xNum ? -1 : 1 // numeric identifiers sort before alphanumeric
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

/** Semver-style compare. Returns null when either side is not parseable. */
export function compareVersions(a: string, b: string): number | null {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa || !pb) return null
  for (let i = 0; i < 3; i++) {
    if (pa.core[i] !== pb.core[i]) return pa.core[i] < pb.core[i] ? -1 : 1
  }
  return comparePre(pa.pre, pb.pre)
}

function isReleaseInfo(value: unknown): value is ReleaseInfo {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.version === 'string' && typeof v.risky === 'boolean' && typeof v.id === 'string'
}

/**
 * Fetch the published release info. Resolves null on any failure (network,
 * timeout, non-200, bad JSON/shape) so callers fail open.
 */
export async function fetchReleaseInfo(timeoutMs = FETCH_TIMEOUT_MS): Promise<ReleaseInfo | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(RELEASE_INFO_PATH, { cache: 'no-store', signal: controller.signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data: unknown = await response.json()
    if (!isReleaseInfo(data)) throw new Error('unexpected release-info shape')
    return data
  } catch (error) {
    console.warn('[SW] release-info unavailable, treating update as not risky:', error)
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Risky only when flagged AND strictly newer than the running build. */
export function isRiskyUpdate(current: string, info: ReleaseInfo | null): boolean {
  if (!info || info.risky !== true) return false
  return compareVersions(info.version, current) === 1
}
