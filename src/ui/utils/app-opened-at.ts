// One look when the app opens: taken when the home chip first appears (after the PIN, not when the code loaded),
// and kept across returns to Home.
let openedAt = 0

export function appOpenedAt(): number {
  return (openedAt ||= Date.now())
}

/** For tests: when the app counts as opened (0: at the next call of `appOpenedAt`). */
export function setAppOpenedAt(at: number): void {
  openedAt = at
}
