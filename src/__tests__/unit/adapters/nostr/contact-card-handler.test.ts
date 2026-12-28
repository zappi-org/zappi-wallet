import { describe, it, expect, vi } from 'vitest'
import { ContactCardHandler } from '@/adapters/nostr/contact-card-handler'
import { NOSTR_KINDS } from '@/core/constants'
import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { ProcessedRecord } from '@/core/types'
import type { RelationState } from '@/core/domain/relation'

const SENDER = 'a'.repeat(64)
const NOW = 1_700_000_000_000
const content = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ version: 1, seq: NOW - 1, expiresAt: NOW + 10_000, mints: ['https://m.example'], relays: ['wss://r.example'], ...over })
const msg = (over: Partial<UnwrappedMessage> = {}): UnwrappedMessage => ({
  eventId: 'e1', content: content(), sender: SENDER, kind: NOSTR_KINDS.CONTACT_CARD, createdAt: NOW - 5, ...over,
})

function setup(state: RelationState | null, opts: { existing?: ProcessedRecord | null; becomes?: RelationState } = {}) {
  const relation = {
    get: vi.fn().mockResolvedValue(state ? { state } : null),
    receive: vi.fn().mockResolvedValue({ relation: { state: opts.becomes ?? 'friend' }, delivered: true }),
  }
  const cards = { saveIfNewer: vi.fn().mockResolvedValue(true), delete: vi.fn().mockResolvedValue(undefined) }
  const store = { findById: vi.fn().mockResolvedValue(opts.existing ?? null), save: vi.fn().mockResolvedValue(undefined) }
  return { relation, cards, store, handler: new ContactCardHandler(relation as never, cards, store, () => NOW) }
}
const saved = (store: { save: ReturnType<typeof vi.fn> }) => store.save.mock.calls.map((c) => c[0].result)

describe('ContactCardHandler.matches', () => {
  const { handler } = setup(null)
  it('takes a contact card from a relation-shaped key only', () => {
    expect(handler.matches(msg())).toBe(true)
    expect(handler.matches(msg({ kind: NOSTR_KINDS.FRIEND_REQUEST }))).toBe(false)
    expect(handler.matches(msg({ sender: 'A'.repeat(64) }))).toBe(false)
  })
})

describe('ContactCardHandler.handle', () => {
  it('treats a card for my request as their accept, then keeps the card', async () => {
    const { relation, cards, store, handler } = setup('outgoing')

    await handler.handle(msg())

    expect(relation.receive).toHaveBeenCalledWith(SENDER, 'accept', NOW - 5)
    expect(cards.saveIfNewer).toHaveBeenCalledWith(SENDER, expect.objectContaining({ seq: NOW - 1 }), NOW)
    expect(saved(store)).toEqual(['success'])
  })

  it('keeps the card before it answers the accept, so my card can go to the relays in theirs', async () => {
    const { relation, cards, handler } = setup('outgoing')

    await handler.handle(msg())

    expect(cards.saveIfNewer.mock.invocationCallOrder[0]).toBeLessThan(relation.receive.mock.invocationCallOrder[0])
  })

  it('marks the card pending when my own card could not be sent, and sends it once more when it comes round again', async () => {
    const first = setup('outgoing')
    first.relation.receive.mockResolvedValue({ relation: { state: 'friend' }, delivered: false })

    await first.handler.handle(msg())
    expect(first.cards.saveIfNewer).toHaveBeenCalledOnce()
    expect(saved(first.store)).toEqual(['pending'])

    const again = setup('friend', { existing: { externalId: 'e1', processedAt: 1, result: 'pending' } })
    await again.handler.handle(msg())
    expect(again.relation.receive).toHaveBeenCalledWith(SENDER, 'accept', NOW - 5)
    expect(saved(again.store)).toEqual(['success'])
  })

  it('keeps it pending while the resend keeps failing', async () => {
    const { relation, store, handler } = setup('friend', { existing: { externalId: 'e1', processedAt: 1, result: 'pending' } })
    relation.receive.mockResolvedValue({ relation: { state: 'friend' }, delivered: false })

    await handler.handle(msg())

    expect(saved(store)).toEqual(['pending'])
  })

  it('keeps a friend’s card without sending it to the relation service, so two friends never answer each other forever', async () => {
    const { relation, cards, store, handler } = setup('friend')

    await handler.handle(msg())

    expect(relation.receive).not.toHaveBeenCalled()
    expect(cards.saveIfNewer).toHaveBeenCalledOnce()
    expect(saved(store)).toEqual(['success'])
  })

  it('keeps no card when the accept was too old to make us friends', async () => {
    const { cards, store, handler } = setup('outgoing', { becomes: 'outgoing' })

    await handler.handle(msg())

    expect(cards.delete).toHaveBeenCalledExactlyOnceWith(SENDER)
    expect(saved(store)).toEqual(['skipped'])
  })

  it.each<[RelationState | null]>([[null], ['none'], ['incoming'], ['blocked']])(
    'keeps nothing from someone who is %s',
    async (state) => {
      const { relation, cards, store, handler } = setup(state)

      await handler.handle(msg())

      expect(relation.receive).not.toHaveBeenCalled()
      expect(cards.saveIfNewer).not.toHaveBeenCalled()
      expect(saved(store)).toEqual(['skipped'])
    },
  )

  it('skips a card that is not valid, before looking at the relation', async () => {
    const { relation, store, handler } = setup('friend')

    await handler.handle(msg({ content: content({ mints: ['http://x.example'] }) }))

    expect(relation.get).not.toHaveBeenCalled()
    expect(saved(store)).toEqual(['skipped'])
  })

  it('leaves a card from a newer app as seen so an updated app can take it', async () => {
    const { cards, store, handler } = setup('friend')

    await handler.handle(msg({ content: content({ version: 2 }) }))

    expect(cards.saveIfNewer).not.toHaveBeenCalled()
    expect(saved(store)).toEqual(['seen'])
  })

  it('does not take a message it already finished, but takes one marked seen or failed', async () => {
    for (const result of ['success', 'skipped'] as const) {
      const { relation, handler } = setup('friend', { existing: { externalId: 'e1', processedAt: 1, result } })
      await handler.handle(msg())
      expect(relation.get).not.toHaveBeenCalled()
    }
    for (const result of ['seen', 'failed'] as const) {
      const { cards, handler } = setup('friend', { existing: { externalId: 'e1', processedAt: 1, result } })
      await handler.handle(msg())
      expect(cards.saveIfNewer).toHaveBeenCalledOnce()
    }
  })

  it('records nothing when the service throws, so a replay can try again', async () => {
    const { relation, store, handler } = setup('outgoing')
    relation.receive.mockRejectedValue(new Error('disk full'))

    await expect(handler.handle(msg())).rejects.toThrow('disk full')

    expect(store.save).not.toHaveBeenCalled()
  })

  it('records nothing when keeping the card fails, and a replay then keeps it as a friend’s card', async () => {
    const { relation, cards, store, handler } = setup('outgoing')
    cards.saveIfNewer.mockRejectedValueOnce(new Error('disk full'))

    await expect(handler.handle(msg())).rejects.toThrow('disk full')
    expect(store.save).not.toHaveBeenCalled()

    relation.get.mockResolvedValue({ state: 'friend' })
    relation.receive.mockClear()
    await handler.handle(msg())

    expect(relation.receive).not.toHaveBeenCalled()
    expect(cards.saveIfNewer).toHaveBeenCalledTimes(2)
    expect(saved(store)).toEqual(['success'])
  })
})
