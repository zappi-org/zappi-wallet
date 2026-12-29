import { describe, it, expect } from 'vitest'
import type { RelationState } from '@/core/domain/relation'
import { defaultRoute, groupRoutes, preselectedRoute } from '@/utils/send-routes'
import type { AddressKind } from '@/utils/contact-relation'

const BOB = 'b'.repeat(64)
const JIA = 'c'.repeat(64)

/** npub:* and name@zappi.space are zappi (npub:bob and bob@zappi.space are the same person); other name@domain are LNURL. */
const kindOf = (v: string): AddressKind => (v.startsWith('npub:') ? 'npub' : v.endsWith('@zappi.space') ? 'nip05' : v.includes('@') ? 'lnurl' : 'other')
const pubkeyOf = (v: string) => ({ 'npub:bob': BOB, 'bob@zappi.space': BOB, 'npub:jia': JIA }[v])
const addr = (...values: string[]) => values.map((value, i) => ({ id: `a${i + 1}`, value }))
const plan = (values: string[], states: Record<string, RelationState> = {}) =>
  groupRoutes({ addresses: addr(...values), kindOf, pubkeyOf, stateOf: (pk) => states[pk] })

describe('groupRoutes', () => {
  it('puts one person\'s npub and NIP-05 in one route, showing the NIP-05', () => {
    const routes = plan(['npub:bob', 'bob@zappi.space'])
    expect(routes).toHaveLength(1)
    expect(routes[0]).toMatchObject({ kind: 'zappi', pubkey: BOB, label: 'bob@zappi.space', address: 'npub:bob', addressIds: ['a1', 'a2'] })
  })

  it('keeps different people apart, and every LNURL its own route', () => {
    const routes = plan(['npub:bob', 'npub:jia', 'bob@getalby.com', 'bob@strike.me'])
    expect(routes.map((r) => [r.kind, r.id])).toEqual([['zappi', 'a1'], ['zappi', 'a2'], ['lnurl', 'a3'], ['lnurl', 'a4']])
  })

  it('takes the relation of the person, and blocks a blocked person\'s zappi route only', () => {
    const routes = plan(['bob@zappi.space', 'bob@getalby.com'], { [BOB]: 'blocked' })
    expect(routes[0]).toMatchObject({ state: 'blocked', blocked: true })
    expect(routes[1]).toMatchObject({ state: 'none', blocked: false })
  })

  it('treats an address that is neither as another kind', () => {
    expect(plan(['lno1abc'])[0].kind).toBe('other')
  })
})

describe('preselectedRoute', () => {
  it('goes to a friend\'s zappi route', () => {
    const routes = plan(['bob@zappi.space', 'bob@getalby.com'], { [BOB]: 'friend' })
    expect(preselectedRoute(routes)?.kind).toBe('zappi')
  })

  it('goes to the address that arrives at once for anyone who is not a friend', () => {
    for (const state of ['none', 'outgoing', 'incoming'] as const) {
      const routes = plan(['bob@zappi.space', 'bob@getalby.com'], { [BOB]: state })
      expect(preselectedRoute(routes)?.kind).toBe('lnurl')
    }
  })

  it('falls back to zappi when it is all there is, and skips a blocked route', () => {
    expect(preselectedRoute(plan(['bob@zappi.space']))?.kind).toBe('zappi')
    expect(preselectedRoute(plan(['bob@zappi.space', 'bob@getalby.com'], { [BOB]: 'blocked' }))?.kind).toBe('lnurl')
    expect(preselectedRoute(plan(['bob@zappi.space'], { [BOB]: 'blocked' }))).toBeUndefined()
  })

  it('prefers the friend among several people', () => {
    const routes = plan(['npub:jia', 'npub:bob'], { [BOB]: 'friend' })
    expect(preselectedRoute(routes)?.pubkey).toBe(BOB)
  })
})

describe('defaultRoute', () => {
  const routes = plan(['npub:bob', 'bob@zappi.space', 'bob@getalby.com'])

  it('finds the route by any of its address ids', () => {
    expect(defaultRoute(routes, 'a2')?.kind).toBe('zappi')
    expect(defaultRoute(routes, 'a3')?.kind).toBe('lnurl')
  })

  it('is none without a default, for an unknown id and for a blocked route', () => {
    expect(defaultRoute(routes, undefined)).toBeUndefined()
    expect(defaultRoute(routes, 'zzz')).toBeUndefined()
    expect(defaultRoute(plan(['bob@zappi.space', 'bob@getalby.com'], { [BOB]: 'blocked' }), 'a1')).toBeUndefined()
  })
})
