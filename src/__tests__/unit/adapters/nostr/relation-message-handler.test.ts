import { describe, it, expect, vi } from 'vitest'
import { RelationMessageHandler } from '@/adapters/nostr/relation-message-handler'
import { NOSTR_KINDS } from '@/core/constants'
import type { UnwrappedMessage } from '@/core/ports/driven/nostr-gateway.port'
import type { ProcessedRecord } from '@/core/types'

const SENDER = 'a'.repeat(64)
const msg = (over: Partial<UnwrappedMessage> = {}): UnwrappedMessage => ({
  eventId: 'e1',
  content: '',
  sender: SENDER,
  kind: NOSTR_KINDS.FRIEND_REQUEST,
  createdAt: 1_700_000_000_000,
  ...over,
})

function setup(existing: ProcessedRecord | null = null) {
  const relation = { receive: vi.fn().mockResolvedValue({ delivered: true }) }
  const store = { findById: vi.fn().mockResolvedValue(existing), save: vi.fn().mockResolvedValue(undefined) }
  return { relation, store, handler: new RelationMessageHandler(relation as never, store) }
}

describe('RelationMessageHandler.matches', () => {
  const { handler } = setup()

  it('takes a friend request from a relation-shaped key', () => {
    expect(handler.matches(msg())).toBe(true)
  })

  it.each([
    ['a plain DM', { kind: NOSTR_KINDS.PRIVATE_DM }],
    ['a contact card', { kind: NOSTR_KINDS.CONTACT_CARD }],
    ['an upper-case key', { sender: 'A'.repeat(64) }],
    ['a short key', { sender: 'abc' }],
  ])('leaves %s to the other handlers', (_name, over) => {
    expect(handler.matches(msg(over))).toBe(false)
  })
})

describe('RelationMessageHandler.handle', () => {
  it('passes the request to the relation service with the rumor time, then records it', async () => {
    const { relation, store, handler } = setup()

    await handler.handle(msg())

    expect(relation.receive).toHaveBeenCalledWith(SENDER, 'request', 1_700_000_000_000)
    expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'e1', result: 'success' }))
  })

  it('does not apply a message it already handled', async () => {
    const { relation, store, handler } = setup({ externalId: 'e1', processedAt: 1, result: 'success' })

    await handler.handle(msg())

    expect(relation.receive).not.toHaveBeenCalled()
    expect(store.save).not.toHaveBeenCalled()
  })

  it('takes a message the router only marked seen', async () => {
    const { relation, handler } = setup({ externalId: 'e1', processedAt: 1, result: 'seen' })

    await handler.handle(msg())

    expect(relation.receive).toHaveBeenCalledOnce()
  })

  it('takes a message recorded as failed', async () => {
    const { relation, handler } = setup({ externalId: 'e1', processedAt: 1, result: 'failed' })

    await handler.handle(msg())

    expect(relation.receive).toHaveBeenCalledOnce()
  })

  it('leaves the message unrecorded when the answer did not go out, so a replay sends it again', async () => {
    const { relation, store, handler } = setup()
    relation.receive.mockResolvedValue({ delivered: false })

    await handler.handle(msg())

    expect(store.save).not.toHaveBeenCalled()
  })

  it('does not record the message when the service throws, so a retry can run', async () => {
    const { relation, store, handler } = setup()
    relation.receive.mockRejectedValue(new Error('disk full'))

    await expect(handler.handle(msg())).rejects.toThrow('disk full')

    expect(store.save).not.toHaveBeenCalled()
  })
})
