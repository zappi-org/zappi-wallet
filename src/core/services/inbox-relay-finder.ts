import { NOSTR_KINDS, DISCOVERY_RELAYS } from '@/core/constants'
import { CARD_LIMITS, readRelay } from '@/core/domain/contact-card'
import type { NostrEvent } from '@/core/domain/nostr'
import type { NostrGateway } from '@/core/ports/driven/nostr-gateway.port'

const STEP_MS = 4000
const TOTAL_MS = 10000
const WRITE_RELAYS_TRIED = 5

/** A relay anyone on the internet could run: no address literal, single-label or local name, and no login in the URL. */
function publicRelay(v: unknown): string | null {
  const url = readRelay(v)
  if (!url) return null
  const { hostname: named, username, password } = new URL(url)
  const hostname = named.replace(/\.$/, '') // `localhost.` is the same host as `localhost`
  const local = !hostname.includes('.') || /^[\d.]+$/.test(hostname) || hostname.startsWith('[') || /\.(local|localhost|internal)$/.test(hostname)
  return local || username || password ? null : url
}

/** The relays named by the newest event's tags of this name; a stranger wrote it, so bad ones and repeats are dropped. */
function relaysIn(events: NostrEvent[], tag: string, keep: (t: string[]) => boolean = () => true): string[] {
  const newest = [...events].sort((a, b) => b.created_at - a.created_at)[0]
  const urls = new Map<string, string>()
  for (const t of newest?.tags ?? []) {
    const url = t[0] === tag && keep(t) ? publicRelay(t[1]) : null
    if (url && !urls.has(url.toLowerCase())) urls.set(url.toLowerCase(), url)
  }
  return [...urls.values()].slice(0, CARD_LIMITS.relays)
}

/**
/** What a search may ask besides my relays and the discovery relays: places a stranger chose. */
export interface FindInboxRelaysOptions {
  /** Relays an nprofile named, asked first. */
  hints?: string[]
  /** Follow their 10002 to the relays they write to. */
  theirRelays?: boolean
}

/**
 * Where to send to someone known only by their key: their 10050, asked first of the hinted relays,
 * then of mine, then of the discovery relays and, when allowed, of the relays their 10002 names.
 * Only a send should allow what a stranger chose (hints, their relays): looking an address up must not
 * open a connection to a place the sender of a QR picked.
 * Each step is cut off after STEP_MS, connecting included, and the whole search after TOTAL_MS;
 * empty when nothing is found.
 */
export async function findInboxRelays(
  nostr: Pick<NostrGateway, 'queryEvents' | 'queryEventsFrom'>,
  pubkey: string,
  { hints = [], theirRelays = false }: FindInboxRelaysOptions = {},
): Promise<string[]> {
  const deadline = Date.now() + TOTAL_MS
  const step = async <T>(ask: (ms: number) => Promise<T>, none: T): Promise<T> => {
    const ms = Math.min(STEP_MS, deadline - Date.now())
    if (ms <= 0) return none
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([ask(ms), new Promise<T>((resolve) => { timer = setTimeout(() => resolve(none), ms) })])
    } catch (err) {
      console.warn('[findInboxRelays] a lookup step failed:', err)
      return none
    } finally {
      clearTimeout(timer)
    }
  }
  const dmList = { kinds: [NOSTR_KINDS.DM_RELAY_LIST], authors: [pubkey], limit: 1 }
  const inboxOn = (relays: string[]) => step(async (ms) => relaysIn(await nostr.queryEventsFrom(relays, [dmList], ms), 'relay'), [])

  const hinted = [...new Set(hints.map(publicRelay).filter((r): r is string => r !== null))].slice(0, CARD_LIMITS.relays)
  if (hinted.length > 0) {
    const found = await inboxOn(hinted)
    if (found.length > 0) return found
  }

  const mine = await step(async () => relaysIn(await nostr.queryEvents([dmList]), 'relay'), [])
  if (mine.length > 0) return mine

  const lists = await step(
    (ms) => nostr.queryEventsFrom(
      [...DISCOVERY_RELAYS],
      [{ kinds: [NOSTR_KINDS.DM_RELAY_LIST, NOSTR_KINDS.RELAY_LIST], authors: [pubkey] }],
      ms,
    ),
    [] as NostrEvent[],
  )
  const direct = relaysIn(lists.filter((e) => e.kind === NOSTR_KINDS.DM_RELAY_LIST), 'relay')
  if (direct.length > 0) return direct
  if (!theirRelays) return []
  const writes = relaysIn(
    lists.filter((e) => e.kind === NOSTR_KINDS.RELAY_LIST),
    'r',
    (t) => t[2] === undefined || t[2] === 'write',
  ).slice(0, WRITE_RELAYS_TRIED)
  return writes.length > 0 ? inboxOn(writes) : []
}
