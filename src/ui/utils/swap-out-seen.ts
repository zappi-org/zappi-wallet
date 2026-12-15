/** Device-local UI state: finished payouts the user already confirmed on the home chip. */
const SEEN_KEY = 'zappi-swapout-seen'
const KEEP = 50

export function readSeenSwapOuts(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Remembers the newest `KEEP` ids; older ones fall off so the list stays small. */
export function markSwapOutSeen(id: string): void {
  try {
    const ids = [...readSeenSwapOuts()].filter((existing) => existing !== id)
    ids.push(id)
    localStorage.setItem(SEEN_KEY, JSON.stringify(ids.slice(-KEEP)))
  } catch {
    // Storage unavailable: the chip may show again next launch.
  }
}
