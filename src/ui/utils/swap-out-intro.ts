/** Device-local UI preference: the payout intro sheet is not opened automatically once dismissed for good. */
const SEEN_KEY = 'zappi-swapout-intro-seen'

export function isSwapOutIntroSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1'
  } catch {
    return false
  }
}

export function setSwapOutIntroSeen(seen: boolean): void {
  try {
    if (seen) localStorage.setItem(SEEN_KEY, '1')
    else localStorage.removeItem(SEEN_KEY)
  } catch {
    // Storage unavailable: the intro simply shows again next time.
  }
}
