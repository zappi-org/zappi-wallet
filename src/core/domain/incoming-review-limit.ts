/**
 * Which waiting tokens to let go when too many wait.
 *
 * Only a token the user has not decided about counts (a held one is theirs to keep), and the
 * oldest go first.
 */

export function reviewsOverLimit(
  waiting: ReadonlyArray<{ externalId: string; queuedAt: number }>,
  limit: number,
): string[] {
  const extra = waiting.length - limit
  if (extra <= 0) return []
  return [...waiting]
    .sort((a, b) => a.queuedAt - b.queuedAt)
    .slice(0, extra)
    .map((r) => r.externalId)
}
