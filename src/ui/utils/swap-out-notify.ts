/** Device-local UI preference: the payout notification-consent sheet is offered once, then never again on its own. */
const SEEN_KEY = 'zappi-swapout-notify-seen'

export function isSwapOutNotifySeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1'
  } catch {
    return false
  }
}

export function setSwapOutNotifySeen(seen: boolean): void {
  try {
    if (seen) localStorage.setItem(SEEN_KEY, '1')
    else localStorage.removeItem(SEEN_KEY)
  } catch {
    // Storage unavailable: the sheet simply shows again next time.
  }
}
