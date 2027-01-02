import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import type { DomainEvent } from '@/core/events/domain-events'
import type { StoredFriendCard } from '@/core/domain/contact-card'
import { NoRelaysError } from '@/core/errors'
import { RelationService } from '@/core/services/relation.service'
import { RELATION } from '@/core/constants'
import type { Relation, RelationState } from '@/core/domain/relation'
import type { RelationRepository } from '@/core/ports/driven/relation.repository.port'
import type { RelationMessenger } from '@/core/ports/driven/relation-messenger.port'

const key = (n: number) => n.toString(16).padStart(64, '0')

function memoryRepo(): RelationRepository & { rows: Map<string, Relation> } {
  const rows = new Map<string, Relation>()
  return {
    rows,
    get: async (p) => rows.get(p) ?? null,
    list: async () => [...rows.values()],
    listByState: async (s: RelationState) => [...rows.values()].filter((r) => r.state === s),
    update: async (p, change) => {
      const { save, result } = change(rows.get(p) ?? null)
      if (save) rows.set(p, { ...save })
      return result
    },
  }
}

describe('RelationService', () => {
  let repo: ReturnType<typeof memoryRepo>
  let messenger: {
    sendRequest: ReturnType<typeof vi.fn>
    sendAccept: ReturnType<typeof vi.fn>
    sendCard: ReturnType<typeof vi.fn>
    requestCard: ReturnType<typeof vi.fn>
    sendPaymentRequest: ReturnType<typeof vi.fn>
  }
  let clock: number
  let ids: number
  let service: RelationService

  beforeEach(() => {
    repo = memoryRepo()
    messenger = {
      sendRequest: vi.fn().mockResolvedValue(undefined),
      sendAccept: vi.fn().mockResolvedValue(undefined),
      sendCard: vi.fn().mockResolvedValue(undefined),
      requestCard: vi.fn().mockResolvedValue(undefined),
      sendPaymentRequest: vi.fn().mockResolvedValue(undefined),
    }
    clock = 10_000_000
    ids = 0
    service = new RelationService(repo, messenger as RelationMessenger, {
      now: () => clock,
      newChangeId: () => `id-${++ids}`,
    })
  })

  it('sends a request and keeps it as outgoing', async () => {
    const result = await service.act(key(1), 'request')

    expect(result).toMatchObject({ ok: true, value: { delivered: true, relation: { state: 'outgoing' } } })
    expect(messenger.sendRequest).toHaveBeenCalledWith(key(1), undefined)
    expect((await service.get(key(1)))?.state).toBe('outgoing')
  })

  it('gives the relays an address named to the request, and says so when nobody knows where to send to', async () => {
    await service.act(key(1), 'request', ['wss://hint.example'])
    expect(messenger.sendRequest).toHaveBeenCalledWith(key(1), ['wss://hint.example'])

    messenger.sendRequest.mockRejectedValueOnce(new NoRelaysError())
    expect(await service.act(key(2), 'request')).toMatchObject({ ok: true, value: { delivered: false, failure: 'no-relays' } })
  })

  it('keeps the change when sending fails, and the same action sends it again', async () => {
    messenger.sendRequest.mockRejectedValueOnce(new Error('relay down'))

    const result = await service.act(key(1), 'request')

    expect(result).toMatchObject({ ok: true, value: { delivered: false } })
    expect((await service.get(key(1)))?.state).toBe('outgoing')
    await service.act(key(1), 'request')
    expect(messenger.sendRequest).toHaveBeenCalledTimes(2)
  })

  it('keeps a friendship when the accept fails to send, and accepting again sends it', async () => {
    await service.receive(key(2), 'request', clock)
    messenger.sendAccept.mockRejectedValueOnce(new Error('relay down'))

    const first = await service.act(key(2), 'accept')
    expect(first).toMatchObject({ ok: true, value: { delivered: false, relation: { state: 'friend' } } })

    const again = await service.act(key(2), 'accept')
    expect(again).toMatchObject({ ok: true, value: { delivered: true } })
    expect(messenger.sendAccept).toHaveBeenCalledTimes(2)
  })

  it('sends my card when their accept makes us friends', async () => {
    await service.act(key(3), 'request')
    clock += 5_000

    await service.receive(key(3), 'accept', clock)

    expect(messenger.sendCard).toHaveBeenCalledExactlyOnceWith(key(3))
  })

  it('keeps the friendship when my card fails to send, and sends it again on their next accept', async () => {
    await service.act(key(3), 'request')
    clock += 5_000
    messenger.sendCard.mockRejectedValueOnce(new Error('relay down'))

    const first = await service.receive(key(3), 'accept', clock)
    expect(first).toMatchObject({ delivered: false, relation: { state: 'friend' } })

    const again = await service.receive(key(3), 'accept', clock)
    expect(again.delivered).toBe(true)
    expect(messenger.sendCard).toHaveBeenCalledTimes(2)
  })

  it('rejects an action that does not fit and saves nothing', async () => {
    expect(await service.act(key(1), 'unfriend')).toEqual({ ok: false, error: 'invalid-transition' })
    expect(repo.rows.size).toBe(0)
  })

  it('turns a request from a stranger into a waiting request, then a friend on accept', async () => {
    await service.receive(key(2), 'request', clock)
    expect((await service.listIncoming()).map((r) => r.pubkey)).toEqual([key(2)])

    await service.act(key(2), 'accept')

    expect(messenger.sendAccept).toHaveBeenCalledWith(key(2))
    expect((await service.get(key(2)))?.state).toBe('friend')
    expect(await service.listIncoming()).toEqual([])
  })

  it('does not save or notify when a message changes nothing', async () => {
    const result = await service.receive(key(3), 'accept', clock)

    expect(result.relation.state).toBe('none')
    expect(repo.rows.size).toBe(0)
    expect(messenger.sendAccept).not.toHaveBeenCalled()
    expect(messenger.sendCard).not.toHaveBeenCalled()
  })

  it('answers a friend who asks again', async () => {
    await service.receive(key(4), 'request', clock)
    await service.act(key(4), 'accept')
    messenger.sendAccept.mockClear()

    await service.receive(key(4), 'request', clock + 1000)

    expect(messenger.sendAccept).toHaveBeenCalledTimes(1)
  })

  it('ignores a replayed request after a decline', async () => {
    await service.receive(key(5), 'request', clock - 2000)
    clock += 5000
    await service.act(key(5), 'decline')
    clock += 5000

    await service.receive(key(5), 'request', clock - 12_000)

    expect((await service.get(key(5)))?.state).toBe('none')
  })

  it.each(['asking first', 'their request first'])(
    'ends as a friendship when both ask at once (%s)',
    async (order) => {
      const mine = () => service.act(key(6), 'request')
      const theirs = () => service.receive(key(6), 'request', clock)

      await Promise.all(order === 'asking first' ? [mine(), theirs()] : [theirs(), mine()])

      expect((await service.get(key(6)))?.state).toBe('friend')
      expect(messenger.sendAccept).toHaveBeenCalledWith(key(6))
    },
  )

  it('keeps the requests already waiting when the inbox is full, and drops the new one', async () => {
    for (let i = 0; i < RELATION.INBOX_LIMIT; i++) await service.receive(key(100 + i), 'request', clock)

    await service.receive(key(999), 'request', clock)

    expect(await service.listIncoming()).toHaveLength(RELATION.INBOX_LIMIT)
    expect(await service.get(key(999))).toBeNull()
  })

  it('still takes an answer from someone I asked when the inbox is full', async () => {
    await service.act(key(7), 'request')
    for (let i = 0; i < RELATION.INBOX_LIMIT; i++) await service.receive(key(100 + i), 'request', clock)

    await service.receive(key(7), 'request', clock)

    expect((await service.get(key(7)))?.state).toBe('friend')
  })

  it('ends only requests older than the limit', async () => {
    await service.act(key(8), 'request')
    clock += RELATION.REQUEST_TTL_MS - 1
    await service.act(key(9), 'request')
    clock += 1

    expect(await service.expireStaleRequests()).toBe(1)

    expect((await service.get(key(8)))?.state).toBe('none')
    expect((await service.get(key(9)))?.state).toBe('outgoing')
  })

  it('does not end a request that was answered in the meantime', async () => {
    await service.act(key(10), 'request')
    await service.receive(key(10), 'accept', clock + 5000)
    clock += RELATION.REQUEST_TTL_MS

    expect(await service.expireStaleRequests()).toBe(0)
    expect((await service.get(key(10)))?.state).toBe('friend')
  })

  it('ends a request I received once it is as old as the limit', async () => {
    await service.receive(key(11), 'request', clock)
    clock += RELATION.REQUEST_TTL_MS - 1
    expect(await service.expireStaleRequests()).toBe(0)

    clock += 1

    expect(await service.expireStaleRequests()).toBe(1)
    expect((await service.get(key(11)))?.state).toBe('none')
  })

  it('ends a request that took days to arrive at the same time as the sender does', async () => {
    const sentAt = clock
    clock += 5 * 24 * 60 * 60 * 1000
    await service.receive(key(13), 'request', sentAt)

    clock = sentAt + RELATION.REQUEST_TTL_MS
    expect(await service.expireStaleRequests()).toBe(1)
    expect((await service.get(key(13)))?.state).toBe('none')
  })

  it('does not bring back a request that ended, when the same old message comes again', async () => {
    const sentAt = clock
    await service.receive(key(12), 'request', sentAt)
    clock += RELATION.REQUEST_TTL_MS
    await service.expireStaleRequests()

    await service.receive(key(12), 'request', sentAt)

    expect((await service.get(key(12)))?.state).toBe('none')
  })
})

describe('RelationService events and cards', () => {
  let repo: ReturnType<typeof memoryRepo>
  let emit: Mock<(event: DomainEvent) => void>
  let cards: { get: Mock<(pubkey: string) => Promise<StoredFriendCard | null>>; delete: Mock<(pubkey: string) => Promise<void>> }
  let service: RelationService
  let clock: number

  beforeEach(() => {
    repo = memoryRepo()
    emit = vi.fn<(event: DomainEvent) => void>()
    cards = {
      get: vi.fn<(pubkey: string) => Promise<StoredFriendCard | null>>().mockResolvedValue(null),
      delete: vi.fn<(pubkey: string) => Promise<void>>().mockResolvedValue(undefined),
    }
    clock = 10_000_000
    service = new RelationService(
      repo,
      { sendRequest: vi.fn(), sendAccept: vi.fn(), sendCard: vi.fn(), requestCard: vi.fn(), sendPaymentRequest: vi.fn() } as unknown as RelationMessenger,
      { now: () => clock, eventBus: { emit }, cards },
    )
  })

  const befriend = async (n: number) => {
    await service.receive(key(n), 'request', clock)
    await service.act(key(n), 'accept')
  }

  it('says a relation changed when one did, and not when nothing changed', async () => {
    await service.receive(key(1), 'request', clock)
    expect(emit).toHaveBeenCalledWith({ type: 'relations:changed', payload: {} })

    emit.mockClear()
    await service.receive(key(1), 'accept', clock)
    expect(emit).not.toHaveBeenCalled()
  })

  it('says so when requests end', async () => {
    await service.act(key(2), 'request')
    emit.mockClear()
    clock += RELATION.REQUEST_TTL_MS

    await service.expireStaleRequests()

    expect(emit).toHaveBeenCalledOnce()
  })

  it.each(['unfriend', 'block'] as const)('forgets the friend card when I %s', async (action) => {
    await befriend(3)

    await service.act(key(3), action)

    expect(cards.delete).toHaveBeenCalledExactlyOnceWith(key(3))
  })

  describe('the friend-ended event', () => {
    const ended = (pubkey: string) => ({ type: 'relation:friend-ended', payload: { pubkey } })

    it.each(['unfriend', 'block'] as const)('is sent when I %s a friend', async (action) => {
      await befriend(6)
      emit.mockClear()

      await service.act(key(6), action)

      expect(emit).toHaveBeenCalledWith(ended(key(6)))
    })

    it('is sent before the relation change is announced', async () => {
      await befriend(7)
      emit.mockClear()

      await service.act(key(7), 'block')

      expect(emit.mock.calls.map(([e]) => e.type)).toEqual(['relation:friend-ended', 'relations:changed'])
    })

    it('is sent once for each friend that ends', async () => {
      await befriend(8)
      await befriend(9)
      emit.mockClear()

      await service.act(key(8), 'block')
      await service.act(key(9), 'unfriend')

      expect(emit.mock.calls.filter(([e]) => e.type === 'relation:friend-ended')).toHaveLength(2)
    })

    it.each([
      ['a request I declined', async () => { await service.receive(key(10), 'request', clock); await service.act(key(10), 'decline') }],
      ['a stranger I blocked', async () => { await service.act(key(11), 'block') }],
      ['a request that arrived', async () => { await service.receive(key(12), 'request', clock) }],
    ])('is not sent for %s, who never held my card', async (_name, run) => {
      await run()

      expect(emit.mock.calls.filter(([e]) => e.type === 'relation:friend-ended')).toEqual([])
    })

    it('is not sent when a block changes nothing', async () => {
      await befriend(13)
      await service.act(key(13), 'block')
      emit.mockClear()

      await service.act(key(13), 'block')

      expect(emit).not.toHaveBeenCalled()
    })
  })

  it('keeps cards when a relation that was not a friendship ends', async () => {
    await service.receive(key(4), 'request', clock)

    await service.act(key(4), 'decline')

    expect(cards.delete).not.toHaveBeenCalled()
  })

  it('still ends the friendship when the card cannot be forgotten', async () => {
    await befriend(5)
    cards.delete.mockRejectedValue(new Error('disk full'))
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const result = await service.act(key(5), 'unfriend')

    expect(result).toMatchObject({ ok: true, value: { relation: { state: 'none' } } })
  })
})

describe('RelationService.requestMissingCards', () => {
  const held = { pubkey: key(1), receivedAt: 1, card: {} } as unknown as StoredFriendCard
  let repo: ReturnType<typeof memoryRepo>
  let messenger: { [K in keyof RelationMessenger]: Mock<RelationMessenger[K]> }
  let cards: { get: Mock<(pubkey: string) => Promise<StoredFriendCard | null>>; delete: Mock<(pubkey: string) => Promise<void>> }
  let service: RelationService

  const withState = (n: number, state: RelationState) =>
    repo.rows.set(key(n), { pubkey: key(n), state, version: 1, changeId: 'c', source: 'local', closedAt: 0 } as Relation)

  beforeEach(() => {
    repo = memoryRepo()
    messenger = {
      sendRequest: vi.fn().mockResolvedValue(undefined),
      sendAccept: vi.fn().mockResolvedValue(undefined),
      sendCard: vi.fn().mockResolvedValue(undefined),
      requestCard: vi.fn().mockResolvedValue(undefined),
      sendPaymentRequest: vi.fn().mockResolvedValue(undefined),
    }
    cards = { get: vi.fn().mockResolvedValue(null), delete: vi.fn().mockResolvedValue(undefined) }
    service = new RelationService(repo, messenger, { cards })
  })

  describe('sendCardToFriends', () => {
    it('sends my card to each friend and to nobody else', async () => {
      withState(1, 'friend')
      withState(2, 'friend')
      withState(3, 'incoming')
      withState(4, 'outgoing')
      withState(5, 'blocked')

      expect(await service.sendCardToFriends()).toEqual({ sent: 2, missed: [] })

      expect(messenger.sendCard.mock.calls.map((c) => c[0]).sort()).toEqual([key(1), key(2)].sort())
    })

    it('goes on to the next friend when one cannot be reached, and counts both', async () => {
      withState(1, 'friend')
      withState(2, 'friend')
      withState(3, 'friend')
      messenger.sendCard.mockImplementation(async (p: string) => { if (p === key(2)) throw new Error('no relays') })

      expect(await service.sendCardToFriends()).toEqual({ sent: 2, missed: [key(2)] })
      expect(messenger.sendCard).toHaveBeenCalledTimes(3)

      messenger.sendCard.mockClear()
      expect(await service.sendCardToFriends([key(2)])).toEqual({ sent: 0, missed: [key(2)] })
      expect(messenger.sendCard.mock.calls.map((c) => c[0])).toEqual([key(2)])
    })

    it('sends nothing when there are no friends', async () => {
      expect(await service.sendCardToFriends()).toEqual({ sent: 0, missed: [] })
      expect(messenger.sendCard).not.toHaveBeenCalled()
    })
  })

  it('asks only the friends whose card I do not hold', async () => {
    withState(1, 'friend')
    withState(2, 'friend')
    withState(3, 'incoming')
    withState(4, 'outgoing')
    withState(5, 'blocked')
    cards.get.mockImplementation(async (p) => (p === key(1) ? held : null))

    expect(await service.requestMissingCards()).toBe(1)

    expect(messenger.requestCard).toHaveBeenCalledExactlyOnceWith(key(2))
  })

  it('asks a friend once per run, even when they stay silent', async () => {
    withState(1, 'friend')
    await service.requestMissingCards()

    expect(await service.requestMissingCards()).toBe(0)

    expect(messenger.requestCard).toHaveBeenCalledOnce()
  })

  it('asks a friend once when two saves finish together', async () => {
    withState(1, 'friend')
    let release!: () => void
    messenger.requestCard.mockImplementationOnce(() => new Promise<void>((r) => { release = r }))

    const first = service.requestMissingCards()
    await vi.waitFor(() => expect(messenger.requestCard).toHaveBeenCalledOnce())
    const second = service.requestMissingCards()
    release()

    expect(await first + await second).toBe(1)
    expect(messenger.requestCard).toHaveBeenCalledOnce()
  })

  it('asks again later when the ask could not be sent', async () => {
    withState(1, 'friend')
    messenger.requestCard.mockRejectedValueOnce(new Error('no relays'))

    expect(await service.requestMissingCards()).toBe(0)
    expect(await service.requestMissingCards()).toBe(1)
  })

  it('still asks the other friends when one ask fails', async () => {
    withState(1, 'friend')
    withState(2, 'friend')
    messenger.requestCard.mockRejectedValueOnce(new Error('no relays'))

    expect(await service.requestMissingCards()).toBe(1)
  })

  it('asks nobody when cards are not kept here', async () => {
    withState(1, 'friend')
    service = new RelationService(repo, messenger, {})

    expect(await service.requestMissingCards()).toBe(0)
  })
})
