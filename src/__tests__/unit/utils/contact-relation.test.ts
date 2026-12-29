import { describe, it, expect } from 'vitest'
import { addressKind, addressPubkey, contactPubkey, relationView, shortNpub } from '@/utils/contact-relation'
import { nip19 } from 'nostr-tools'

const npubEncode = (hex: string) => nip19.npubEncode(hex)

const HEX = 'a'.repeat(64)

describe('contact-relation', () => {
  it('reads the pubkey from an npub and ignores other addresses', () => {
    const npub = npubEncode(HEX)
    expect(addressPubkey(npub)).toBe(HEX)
    expect(addressPubkey('npub1bad')).toBeUndefined()
    expect(addressPubkey('bob@getalby.com')).toBeUndefined()
  })

  it('picks the first address that names a pubkey, using looked-up NIP-05 names', () => {
    const lnurl = { value: 'carol@walletofsatoshi.com' }
    const zappi = { value: 'bob@zappi.space' }
    expect(contactPubkey([lnurl], { 'carol@walletofsatoshi.com': null })).toBeUndefined()
    expect(contactPubkey([lnurl, zappi], { 'bob@zappi.space': HEX })).toBe(HEX)
    expect(contactPubkey([zappi], {})).toBeUndefined()
  })

  it('tells npub, NIP-05 and LNURL apart', () => {
    expect(addressKind(npubEncode(HEX), {})).toBe('npub')
    expect(addressKind('bob@zappi.space', { 'bob@zappi.space': HEX })).toBe('nip05')
    expect(addressKind('bob@getalby.com', { 'bob@getalby.com': null })).toBe('lnurl')
  })

  it.each([
    ['none', { indicator: null, showRequest: true, canRequest: true, canCancel: false, sendDimmed: false }],
    ['outgoing', { indicator: 'outgoing', showRequest: false, canRequest: false, canCancel: true, sendDimmed: false }],
    ['incoming', { indicator: 'incoming', showRequest: false, canRequest: false, canCancel: false, sendDimmed: false }],
    ['friend', { indicator: 'friend', showRequest: false, canRequest: false, canCancel: false, sendDimmed: false }],
    ['blocked', { indicator: 'blocked', showRequest: false, canRequest: false, canCancel: false, sendDimmed: true }],
  ] as const)('relation view for %s', (state, expected) => {
    expect(relationView(state, true)).toEqual(expected)
  })

  it('cannot request without a pubkey, but still offers the button', () => {
    expect(relationView('none', false)).toMatchObject({ showRequest: true, canRequest: false })
    expect(relationView(undefined, true).indicator).toBeNull()
  })

  it('shortens an npub', () => {
    expect(shortNpub('npub1lkx3dnabcdefghijklmnopq3s0g')).toBe('npub1lkx3d…q3s0g')
    expect(shortNpub('short')).toBe('short')
  })
})
