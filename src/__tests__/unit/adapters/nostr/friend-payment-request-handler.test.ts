import { describe, it, expect, vi } from 'vitest'
import { FriendPaymentRequestHandler } from '@/adapters/nostr/friend-payment-request-handler'
import { NOSTR_KINDS } from '@/core/constants'
import type { RelationState } from '@/core/domain/relation'
import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { ProcessedRecord } from '@/core/types'

const SENDER = 'c'.repeat(64)
const NOW = 1_700_000_000_000
const msg = (over: Partial<UnwrappedMessage> = {}): UnwrappedMessage => ({
  eventId: 'p1', content: 'creqA...', sender: SENDER, kind: NOSTR_KINDS.PAYMENT_REQUEST, createdAt: NOW - 5, ...over,
})

function setup(state: RelationState | null, receive: { ok: true } | { ok: false; error: string } = { ok: true }, existing: ProcessedRecord | null = null) {
  const relation = { get: vi.fn().mockResolvedValue(state ? { state } : null) }
  const requests = { receive: vi.fn().mockResolvedValue(receive) }
  const store = { findById: vi.fn().mockResolvedValue(existing), save: vi.fn().mockResolvedValue(undefined) }
  return { relation, requests, store, handler: new FriendPaymentRequestHandler(relation as never, requests, store as never, () => NOW) }
}
const saved = (store: { save: ReturnType<typeof vi.fn> }) => store.save.mock.calls.map((c) => c[0].result)

describe('FriendPaymentRequestHandler', () => {
  it('takes only kind 14474 from a well-formed sender', () => {
    const { handler } = setup('friend')

    expect(handler.matches(msg())).toBe(true)
    expect(handler.matches(msg({ kind: NOSTR_KINDS.CONTACT_CARD }))).toBe(false)
    expect(handler.matches(msg({ sender: 'nope' }))).toBe(false)
  })

  it('hands a friend’s request to the service with the message’s own time', async () => {
    const { requests, store, handler } = setup('friend')

    await handler.handle(msg())

    expect(requests.receive).toHaveBeenCalledExactlyOnceWith(SENDER, 'creqA...', NOW - 5)
    expect(saved(store)).toEqual(['success'])
  })

  it.each<[RelationState | null]>([[null], ['none'], ['incoming'], ['outgoing'], ['blocked']])(
    'does not hear a request from someone who is %s',
    async (state) => {
      const { requests, store, handler } = setup(state)

      await handler.handle(msg())

      expect(requests.receive).not.toHaveBeenCalled()
      expect(saved(store)).toEqual(['skipped'])
    },
  )

  it.each(['malformed', 'not-from-sender', 'unsupported', 'too-large', 'expired'])(
    'records a request refused as %s as skipped, so it is not tried again',
    async (error) => {
      const { store, handler } = setup('friend', { ok: false, error })

      await handler.handle(msg())

      expect(saved(store)).toEqual(['skipped'])
    },
  )

  it.each(['full', 'not-yet'])('records a request refused as %s as failed, so a later sync tries again', async (error) => {
    const { store, handler } = setup('friend', { ok: false, error })

    await handler.handle(msg())

    expect(saved(store)).toEqual(['failed'])
  })

  it('tries again a message that failed before', async () => {
    const { requests, handler } = setup('friend', { ok: true }, { externalId: 'p1', processedAt: 1, result: 'failed' })

    await handler.handle(msg())

    expect(requests.receive).toHaveBeenCalledTimes(1)
  })

  it('counts a repeat of a request I already hold as done', async () => {
    const { store, handler } = setup('friend', { ok: false, error: 'duplicate' })

    await handler.handle(msg())

    expect(saved(store)).toEqual(['success'])
  })

  it.each<ProcessedRecord['result']>(['success', 'skipped'])('handles a message only once: %s is final', async (result) => {
    const { requests, store, handler } = setup('friend', { ok: true }, { externalId: 'p1', processedAt: 1, result })

    await handler.handle(msg())

    expect(requests.receive).not.toHaveBeenCalled()
    expect(store.save).not.toHaveBeenCalled()
  })
})
