import { describe, it, expect } from 'vitest'
import { nip19 } from 'nostr-tools'
import { classifyScan, offersFriendRequest } from '@/utils/contact-add'

const HEX = 'b'.repeat(64)
const npub = nip19.npubEncode(HEX)

describe('contact-add', () => {
  it('treats an unknown npub / nprofile as a new person', () => {
    expect(classifyScan(` nostr:${npub} `, [])).toEqual({ kind: 'new', pubkey: HEX, value: npub, hints: [] })
    const nprofile = nip19.nprofileEncode({ pubkey: HEX, relays: ['wss://r.example'] })
    expect(classifyScan(nprofile, [{ id: 'x' }])).toMatchObject({ kind: 'new', pubkey: HEX, hints: ['wss://r.example'] })
  })

  it('finds the contact that already holds the key', () => {
    expect(classifyScan(npub, [{ id: 'c1', pubkey: HEX }])).toEqual({ kind: 'existing', pubkey: HEX, contactId: 'c1' })
  })

  it('leaves anything else to the form', () => {
    expect(classifyScan('bob@getalby.com', [])).toEqual({ kind: 'address', value: 'bob@getalby.com' })
    expect(classifyScan('npub1bad', [])).toEqual({ kind: 'address', value: 'npub1bad' })
  })

  it('offers a friend request only for a zappi contact in state none', () => {
    expect(offersFriendRequest(HEX, 'none')).toBe(true)
    expect(offersFriendRequest(HEX, undefined)).toBe(true)
    expect(offersFriendRequest(undefined, 'none')).toBe(false)
    for (const s of ['outgoing', 'incoming', 'friend', 'blocked'] as const) expect(offersFriendRequest(HEX, s)).toBe(false)
  })
})
