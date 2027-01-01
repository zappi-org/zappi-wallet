import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import { nip19 } from 'nostr-tools'
import { PAYMENT_REQUEST } from '@/core/constants'
import type { IncomingPaymentRequest, PaymentRequestStatus } from '@/core/domain/friend-payment-request'
import type { ParsedCashuRequest } from '@/core/domain/input-types'
import type { DomainEvent } from '@/core/events/domain-events'
import type { FriendPaymentRequestRepository } from '@/core/ports/driven/friend-payment-request.repository.port'
import { FriendPaymentRequestService } from '@/core/services/friend-payment-request.service'

const NOW = 1_700_000_000_000
const FRIEND = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)
const target = (hex: string) => nip19.nprofileEncode({ pubkey: hex, relays: [] })

const creq = (id: string, over: Partial<ParsedCashuRequest> = {}): ParsedCashuRequest => ({
  id, amount: 100, unit: 'sat', mints: [], transports: [{ type: 'nostr', target: target(FRIEND) }],
  hasNostrTransport: true, hasPostTransport: false, ...over,
})

function memoryRepo(): FriendPaymentRequestRepository & { rows: Map<string, IncomingPaymentRequest> } {
  const rows = new Map<string, IncomingPaymentRequest>()
  return {
    rows,
    addIfNew: async (r) => (rows.has(r.id) ? false : (rows.set(r.id, { ...r }), true)),
    get: async (id) => rows.get(id) ?? null,
    listByStatus: async (s: PaymentRequestStatus) => [...rows.values()].filter((r) => r.status === s).sort((a, b) => b.receivedAt - a.receivedAt),
    settle: async (id, to) => {
      const held = rows.get(id)
      if (!held || held.status !== 'pending') return false
      rows.set(id, { ...held, status: to })
      return true
    },
    reopen: async (id) => {
      const held = rows.get(id)
      if (!held || held.status !== 'declined') return false
      rows.set(id, { ...held, status: 'pending' })
      return true
    },
  }
}

describe('FriendPaymentRequestService', () => {
  let repo: ReturnType<typeof memoryRepo>
  let emit: Mock<(event: DomainEvent) => void>
  let clock: number
  let service: FriendPaymentRequestService
  const decode = vi.fn<(creq: string) => ParsedCashuRequest>()

  beforeEach(() => {
    repo = memoryRepo()
    emit = vi.fn<(event: DomainEvent) => void>()
    clock = NOW
    decode.mockReset().mockImplementation((c) => creq(c))
    service = new FriendPaymentRequestService(repo, { decodePaymentRequest: decode }, { now: () => clock, eventBus: { emit } })
  })

  it('keeps a friend’s request, says so, and lists it as pending', async () => {
    const result = await service.receive(FRIEND, 'r1', NOW - 1000)

    expect(result).toMatchObject({ ok: true, value: { id: `${FRIEND}:r1`, from: FRIEND, requestId: 'r1', amount: 100, status: 'pending', sentAt: NOW - 1000, receivedAt: NOW } })
    expect(emit).toHaveBeenCalledExactlyOnceWith({ type: 'payment-request:received', payload: { id: `${FRIEND}:r1`, from: FRIEND } })
    expect((await service.listPending()).map((r) => r.id)).toEqual([`${FRIEND}:r1`])
  })

  it('counts the lifetime from when it was sent, not when it arrived', async () => {
    const result = await service.receive(FRIEND, 'r1', NOW - 2 * 24 * 3600 * 1000)

    expect(result.ok && result.value.expiresAt).toBe(NOW - 2 * 24 * 3600 * 1000 + PAYMENT_REQUEST.TTL_MS)
  })

  it('does not keep a request that already outlived its time', async () => {
    expect(await service.receive(FRIEND, 'r1', NOW - PAYMENT_REQUEST.TTL_MS)).toEqual({ ok: false, error: 'expired' })
    expect(repo.rows.size).toBe(0)
    expect(emit).not.toHaveBeenCalled()
  })

  it('does not trust a send time far in the future, but says it may be fine later', async () => {
    expect(await service.receive(FRIEND, 'r1', NOW + 3_600_000)).toEqual({ ok: false, error: 'not-yet' })
  })

  it('refuses what the domain refuses, and keeps nothing', async () => {
    decode.mockReturnValue(creq('r1', { transports: [{ type: 'nostr', target: target(OTHER) }] }))

    expect(await service.receive(FRIEND, 'r1', NOW)).toEqual({ ok: false, error: 'not-from-sender' })
    expect(repo.rows.size).toBe(0)
    expect(emit).not.toHaveBeenCalled()
  })

  it('keeps one request once however often it arrives', async () => {
    await service.receive(FRIEND, 'r1', NOW)
    emit.mockClear()

    expect(await service.receive(FRIEND, 'r1', NOW)).toEqual({ ok: false, error: 'duplicate' })
    expect(repo.rows.size).toBe(1)
    expect(emit).not.toHaveBeenCalled()
  })

  it('does not bring back a request I already paid when it comes again', async () => {
    await service.receive(FRIEND, 'r1', NOW)
    await service.markPaid(`${FRIEND}:r1`)

    expect(await service.receive(FRIEND, 'r1', NOW)).toEqual({ ok: false, error: 'duplicate' })
    expect(repo.rows.get(`${FRIEND}:r1`)?.status).toBe('paid')
  })

  it('stops keeping one friend’s requests past the limit, but not another friend’s', async () => {
    for (let i = 0; i < PAYMENT_REQUEST.PENDING_PER_FRIEND; i++) await service.receive(FRIEND, `r${i}`, NOW)

    expect(await service.receive(FRIEND, 'one-more', NOW)).toEqual({ ok: false, error: 'full' })
    decode.mockImplementation((c) => creq(c, { transports: [{ type: 'nostr', target: target(OTHER) }] }))
    expect((await service.receive(OTHER, 'theirs', NOW)).ok).toBe(true)
  })

  it('still calls a repeat a repeat when the inbox is full', async () => {
    for (let i = 0; i < PAYMENT_REQUEST.PENDING_PER_FRIEND; i++) await service.receive(FRIEND, `r${i}`, NOW)

    expect(await service.receive(FRIEND, 'r0', NOW)).toEqual({ ok: false, error: 'duplicate' })
  })

  it('leaves a lapsed request off the pending list before it is ended', async () => {
    await service.receive(FRIEND, 'r1', NOW)
    clock += PAYMENT_REQUEST.TTL_MS

    expect(await service.listPending()).toEqual([])
    expect(repo.rows.get(`${FRIEND}:r1`)?.status).toBe('pending')
  })

  it('makes room again once a request is paid or declined', async () => {
    for (let i = 0; i < PAYMENT_REQUEST.PENDING_PER_FRIEND; i++) await service.receive(FRIEND, `r${i}`, NOW)
    await service.decline(`${FRIEND}:r0`)

    expect((await service.receive(FRIEND, 'one-more', NOW)).ok).toBe(true)
  })

  describe('answering', () => {
    beforeEach(async () => { await service.receive(FRIEND, 'r1', NOW) })

    it.each([['markPaid', 'paid'], ['decline', 'declined']] as const)('%s ends the request once and leaves it off the pending list', async (method, status) => {
      expect(await service[method](`${FRIEND}:r1`)).toBe(true)

      expect((await service.get(`${FRIEND}:r1`))?.status).toBe(status)
      expect(await service.listPending()).toEqual([])
      expect(await service[method](`${FRIEND}:r1`)).toBe(false)
    })

    it.each([['markPaid'], ['decline']] as const)('%s announces the change once, and only when it took', async (method) => {
      emit.mockClear()
      await service[method](`${FRIEND}:r1`)
      await service[method](`${FRIEND}:r1`)
      expect(emit.mock.calls.filter(([e]) => e.type === 'payment-request:changed')).toEqual([[{ type: 'payment-request:changed', payload: { id: `${FRIEND}:r1` } }]])
    })

    it('clearing a request that had already run out leaves it expired, not declined', async () => {
      clock = NOW + 10 * 3600_000 * 24
      expect(await service.decline(`${FRIEND}:r1`)).toBe(true)
      expect((await service.get(`${FRIEND}:r1`))?.status).toBe('expired')
    })

    it('cannot pay what was declined, nor decline what was paid', async () => {
      await service.decline(`${FRIEND}:r1`)
      expect(await service.markPaid(`${FRIEND}:r1`)).toBe(false)
      expect(repo.rows.get(`${FRIEND}:r1`)?.status).toBe('declined')
    })

    describe('reopen', () => {
      const id = `${FRIEND}:r1`
      const changes = () => emit.mock.calls.filter(([e]) => e.type === 'payment-request:changed').length

      it('brings back a declined request, lists it again and says so', async () => {
        await service.decline(id)
        emit.mockClear()

        expect(await service.reopen(id)).toBe(true)
        expect((await service.listPending()).map((r) => r.id)).toEqual([id])
        expect(emit).toHaveBeenCalledExactlyOnceWith({ type: 'payment-request:changed', payload: { id } })
      })

      it('only brings back a declined one', async () => {
        expect(await service.reopen(id)).toBe(false)
        await service.markPaid(id)
        emit.mockClear()

        expect(await service.reopen(id)).toBe(false)
        expect(repo.rows.get(id)?.status).toBe('paid')
        expect(changes()).toBe(0)
      })

      it('leaves one whose time ran out while it was gone', async () => {
        await service.decline(id)
        clock = repo.rows.get(id)!.expiresAt + 1
        emit.mockClear()

        expect(await service.reopen(id)).toBe(false)
        expect(repo.rows.get(id)?.status).toBe('declined')
        expect(changes()).toBe(0)
      })
    })

    it('knows nothing of a request it never saw', async () => {
      expect(await service.markPaid('nobody:nothing')).toBe(false)
      expect(await service.get('nobody:nothing')).toBeNull()
    })
  })

  describe('markPaidByPayment', () => {
    beforeEach(async () => { await service.receive(FRIEND, 'r1', NOW) })

    it.each([
      ['an nprofile', target(FRIEND)],
      ['an npub', nip19.npubEncode(FRIEND)],
      ['a hex key', FRIEND],
      ['an upper-case hex key', FRIEND.toUpperCase()],
    ])('marks the request paid when the payment went to %s', async (_name, recipient) => {
      expect(await service.markPaidByPayment(recipient, 'r1')).toBe(true)

      expect(repo.rows.get(`${FRIEND}:r1`)?.status).toBe('paid')
    })

    it('does not touch a request with the same id from someone else', async () => {
      expect(await service.markPaidByPayment(target(OTHER), 'r1')).toBe(false)

      expect(repo.rows.get(`${FRIEND}:r1`)?.status).toBe('pending')
    })

    it.each([['an id I never saw', target(FRIEND), 'nope'], ['an address that is none', 'not-an-address', 'r1'], ['nothing', '', 'r1']])('does nothing for %s', async (_n, recipient, requestId) => {
      expect(await service.markPaidByPayment(recipient, requestId)).toBe(false)

      expect(repo.rows.get(`${FRIEND}:r1`)?.status).toBe('pending')
    })

    it('does not mark a request twice', async () => {
      expect(await service.markPaidByPayment(target(FRIEND), 'r1')).toBe(true)

      expect(await service.markPaidByPayment(target(FRIEND), 'r1')).toBe(false)
      expect(repo.rows.get(`${FRIEND}:r1`)?.status).toBe('paid')
    })

    it('does not mark a request I declined', async () => {
      await service.decline(`${FRIEND}:r1`)

      expect(await service.markPaidByPayment(target(FRIEND), 'r1')).toBe(false)
      expect(repo.rows.get(`${FRIEND}:r1`)?.status).toBe('declined')
    })
  })

  describe('expireStale', () => {
    it('ends requests whose time is up and leaves the rest', async () => {
      await service.receive(FRIEND, 'old', NOW)
      clock += PAYMENT_REQUEST.TTL_MS - 1
      await service.receive(FRIEND, 'new', clock)
      clock += 1

      expect(await service.expireStale()).toBe(1)

      expect(repo.rows.get(`${FRIEND}:old`)?.status).toBe('expired')
      expect(repo.rows.get(`${FRIEND}:new`)?.status).toBe('pending')
    })

    it('does not touch a request that was already paid', async () => {
      await service.receive(FRIEND, 'r1', NOW)
      await service.markPaid(`${FRIEND}:r1`)
      clock += PAYMENT_REQUEST.TTL_MS

      expect(await service.expireStale()).toBe(0)
      expect(repo.rows.get(`${FRIEND}:r1`)?.status).toBe('paid')
    })
  })

  it('lists ended requests for the history: paid, declined, expired and lapsed pending ones, not waiting ones', async () => {
    for (const id of ['paid', 'declined', 'lapsed', 'waiting']) await service.receive(FRIEND, id, NOW - 1000)
    await service.markPaid(`${FRIEND}:paid`)
    await service.decline(`${FRIEND}:declined`)
    repo.rows.set(`${FRIEND}:lapsed`, { ...repo.rows.get(`${FRIEND}:lapsed`)!, expiresAt: NOW - 1 })

    const ended = await service.listEnded()

    expect(ended.map((r) => [r.requestId, r.status]).sort()).toEqual([['declined', 'declined'], ['lapsed', 'expired'], ['paid', 'paid']])
  })
})
