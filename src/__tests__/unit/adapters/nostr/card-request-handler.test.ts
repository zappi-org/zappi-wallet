import { describe, it, expect, vi } from 'vitest'
import { CardRequestHandler } from '@/adapters/nostr/card-request-handler'
import { NOSTR_KINDS } from '@/core/constants'
import type { RelationState } from '@/core/domain/relation'
import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { ProcessedRecord } from '@/core/types'

const SENDER = 'c'.repeat(64)
const NOW = 1_700_000_000_000
const card = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ version: 1, seq: NOW - 1, expiresAt: NOW + 10_000, mints: ['https://m.example'], relays: ['wss://new.example'], ...over })
const msg = (over: Partial<UnwrappedMessage> = {}): UnwrappedMessage => ({
  eventId: 'q1', content: card(), sender: SENDER, kind: NOSTR_KINDS.CARD_REQUEST, createdAt: NOW - 5, ...over,
})

function setup(state: RelationState | null, existing: ProcessedRecord | null = null) {
  const relation = { get: vi.fn().mockResolvedValue(state ? { state } : null) }
  const cards = { saveIfNewer: vi.fn().mockResolvedValue(true) }
  const messenger = { sendCard: vi.fn().mockResolvedValue(undefined) }
  const store = { findById: vi.fn().mockResolvedValue(existing), save: vi.fn().mockResolvedValue(undefined) }
  return { relation, cards, messenger, store, handler: new CardRequestHandler(relation as never, cards, messenger, store as never, () => NOW) }
}
const saved = (store: { save: ReturnType<typeof vi.fn> }) => store.save.mock.calls.map((c) => c[0].result)

describe('CardRequestHandler', () => {
  it('takes only kind 14473 from a well-formed sender', () => {
    const { handler } = setup('friend')

    expect(handler.matches(msg())).toBe(true)
    expect(handler.matches(msg({ kind: NOSTR_KINDS.CONTACT_CARD }))).toBe(false)
    expect(handler.matches(msg({ sender: 'not-a-key' }))).toBe(false)
  })

  it('keeps the card they sent and answers with mine, in that order', async () => {
    const { cards, messenger, store, handler } = setup('friend')

    await handler.handle(msg())

    expect(cards.saveIfNewer).toHaveBeenCalledWith(SENDER, expect.objectContaining({ relays: ['wss://new.example'] }), NOW)
    expect(messenger.sendCard).toHaveBeenCalledExactlyOnceWith(SENDER)
    expect(cards.saveIfNewer.mock.invocationCallOrder[0]).toBeLessThan(messenger.sendCard.mock.invocationCallOrder[0])
    expect(saved(store)).toEqual(['success'])
  })

  it.each<[RelationState | null]>([[null], ['none'], ['incoming'], ['outgoing'], ['blocked']])(
    'gives a card to nobody who is %s',
    async (state) => {
      const { cards, messenger, store, handler } = setup(state)

      await handler.handle(msg())

      expect(messenger.sendCard).not.toHaveBeenCalled()
      expect(cards.saveIfNewer).not.toHaveBeenCalled()
      expect(saved(store)).toEqual(['skipped'])
    },
  )

  it.each([['not json', 'nope'], ['a card that already expired', card({ expiresAt: NOW })], ['an http mint only', card({ mints: ['http://x.example'] })]])(
    'does not answer %s',
    async (_name, content) => {
      const { messenger, store, handler } = setup('friend')

      await handler.handle(msg({ content }))

      expect(messenger.sendCard).not.toHaveBeenCalled()
      expect(saved(store)).toEqual(['skipped'])
    },
  )

  it('marks the ask pending when my card could not be sent, and answers once the ask comes round again', async () => {
    const first = setup('friend')
    first.messenger.sendCard.mockRejectedValue(new Error('no relays'))
    await first.handler.handle(msg())
    expect(saved(first.store)).toEqual(['pending'])

    const again = setup('friend', { externalId: 'q1', processedAt: 1, result: 'pending' })
    await again.handler.handle(msg())

    expect(again.messenger.sendCard).toHaveBeenCalledOnce()
    expect(saved(again.store)).toEqual(['success'])
  })

  it.each<ProcessedRecord['result']>(['success', 'skipped'])('answers an ask only once: %s is final', async (result) => {
    const { messenger, store, handler } = setup('friend', { externalId: 'q1', processedAt: 1, result })

    await handler.handle(msg())

    expect(messenger.sendCard).not.toHaveBeenCalled()
    expect(store.save).not.toHaveBeenCalled()
  })
})
