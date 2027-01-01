/**
 * Waiting tokens from one sender are one entry ("3 tokens from Bob"). A token that says nobody sent it
 * cannot be told apart from another such token, so each of those stays its own entry.
 */
export function groupTokens<T extends { review: { senderPubkey?: string; externalId: string } }>(items: T[]): { key: string; items: T[] }[] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = item.review.senderPubkey ? `from:${item.review.senderPubkey}` : `id:${item.review.externalId}`
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  return [...groups].map(([key, list]) => ({ key, items: list }))
}
