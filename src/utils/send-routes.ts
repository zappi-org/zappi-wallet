/** Pure helpers that turn a contact's addresses into the ways a send can go (the address-choice sheet). */

import type { RelationState } from '@/core/domain/relation'
import type { AddressKind } from './contact-relation'

export type RouteKind = 'zappi' | 'lnurl' | 'other'

export interface SendRoute {
  /** The id of its first address; stable for the sheet's radio rows. */
  id: string
  /** Every address id of this route: a person's npub and NIP-05 are one route. */
  addressIds: string[]
  /** What a send goes to. */
  address: string
  /** What the row shows: the NIP-05 when there is one, else the address. */
  label: string
  kind: RouteKind
  pubkey?: string
  /** The relation to that person; always `none` outside zappi. */
  state: RelationState
  /** A blocked person's zappi route cannot be chosen. */
  blocked: boolean
}

interface Input {
  addresses: { id: string; value: string }[]
  kindOf: (value: string) => AddressKind
  pubkeyOf: (value: string) => string | undefined
  stateOf: (pubkey: string) => RelationState | undefined
}

/**
 * One route per person (their npub and NIP-05 together) and one per LNURL or other address.
 * Different people's npubs stay different routes.
 */
export function groupRoutes({ addresses, kindOf, pubkeyOf, stateOf }: Input): SendRoute[] {
  const routes: SendRoute[] = []
  const byPubkey = new Map<string, SendRoute>()
  for (const { id, value } of addresses) {
    const kind = kindOf(value)
    const pubkey = kind === 'npub' || kind === 'nip05' ? pubkeyOf(value) : undefined
    if (pubkey) {
      const found = byPubkey.get(pubkey)
      if (found) {
        found.addressIds.push(id)
        // A readable name beats an npub as the row's text.
        if (kind === 'nip05' && !found.label.includes('@')) found.label = value
        continue
      }
      const state = stateOf(pubkey) ?? 'none'
      const route: SendRoute = { id, addressIds: [id], address: value, label: value, kind: 'zappi', pubkey, state, blocked: state === 'blocked' }
      byPubkey.set(pubkey, route)
      routes.push(route)
    } else {
      routes.push({ id, addressIds: [id], address: value, label: value, kind: kind === 'lnurl' ? 'lnurl' : 'other', state: 'none', blocked: false })
    }
  }
  return routes
}

/** The route a contact's default address points to, if it can be used. */
export function defaultRoute(routes: SendRoute[], defaultAddressId: string | undefined): SendRoute | undefined {
  if (!defaultAddressId) return undefined
  const route = routes.find((r) => r.addressIds.includes(defaultAddressId))
  return route && !route.blocked ? route : undefined
}

/**
 * The row selected when the sheet opens: a friend's zappi route first (nothing to pay, they get it at once),
 * and for anyone else the route that arrives without them doing anything.
 */
export function preselectedRoute(routes: SendRoute[]): SendRoute | undefined {
  const usable = routes.filter((r) => !r.blocked)
  const friend = usable.find((r) => r.kind === 'zappi' && r.state === 'friend')
  return friend ?? usable.find((r) => r.kind !== 'zappi') ?? usable[0]
}
