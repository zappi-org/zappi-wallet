import { describe, it, expect } from 'vitest'
import { blockedRows, blockedSendNeedsUnblock } from '@/utils/contact-relation'

const npubOf = (pk: string) => `npub1${pk}${'x'.repeat(30)}`

describe('blockedRows', () => {
  it('keeps blocked only, newest first, naming contacts and falling back to the short npub', () => {
    const rows = blockedRows(
      [
        { pubkey: 'aa', state: 'blocked', closedAt: 100 },
        { pubkey: 'bb', state: 'friend', closedAt: 300 },
        { pubkey: 'cc', state: 'blocked', closedAt: 200 },
      ],
      (pk) => (pk === 'aa' ? 'Eve' : undefined),
      npubOf,
    )
    expect(rows.map((r) => r.pubkey)).toEqual(['cc', 'aa'])
    expect(rows[0]).toMatchObject({ isContact: false, blockedAt: 200 })
    expect(rows[0].name).toContain('…')
    expect(rows[1]).toMatchObject({ name: 'Eve', isContact: true })
  })
})

describe('blockedSendNeedsUnblock', () => {
  it('stops only for zappi-only contacts', () => {
    expect(blockedSendNeedsUnblock(['npub'])).toBe(true)
    expect(blockedSendNeedsUnblock(['nip05', 'npub'])).toBe(true)
    expect(blockedSendNeedsUnblock(['npub', 'lnurl'])).toBe(false)
    expect(blockedSendNeedsUnblock([])).toBe(false)
  })
})
