import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PAYMENT_REQUEST } from '@/core/constants'
import { PAYMENT_REQUEST_LIMITS } from '@/core/domain/friend-payment-request'
import { FriendPaymentRequestSender } from '@/core/services/friend-payment-request-sender.service'

const NOW = 1_700_000_000_000
const FRIEND = 'a'.repeat(64)
const ME = 'c'.repeat(64)
const MINT = 'https://mint.example'

function setup(over: { state?: string | null; identity?: { pubkey: string; relays: string[] } | null; sendFails?: boolean } = {}) {
  const relation = { get: vi.fn().mockResolvedValue(over.state === null ? null : { state: over.state ?? 'friend' }) }
  const messenger = { sendPaymentRequest: vi.fn().mockImplementation(async () => { if (over.sendFails) throw new Error('no relays') }) }
  const paymentRequest = { createNostrPaymentRequest: vi.fn().mockReturnValue({ request: 'creqA-made', id: 'friend-1' }) }
  const receiveRequest = { create: vi.fn().mockResolvedValue({ id: 'rr-1' }), cancel: vi.fn().mockResolvedValue(undefined) }
  const crypto = { encodeNprofile: vi.fn().mockReturnValue('nprofile1me') }
  const identity = over.identity === undefined ? { pubkey: ME, relays: ['wss://me.example'] } : over.identity
  const sender = new FriendPaymentRequestSender(relation, messenger, paymentRequest, receiveRequest, crypto, () => identity, { now: () => NOW })
  return { sender, relation, messenger, paymentRequest, receiveRequest, crypto }
}

describe('FriendPaymentRequestSender', () => {
  beforeEach(() => vi.clearAllMocks())

  it('makes a creq that pays me, records it as a receive request, and sends it to the friend', async () => {
    const { sender, messenger, paymentRequest, receiveRequest, crypto } = setup()

    const result = await sender.request(FRIEND, { amount: 42, mintUrl: MINT, description: ' pizza ' })

    expect(result).toEqual({ ok: true, value: { requestId: 'friend-1' } })
    expect(crypto.encodeNprofile).toHaveBeenCalledWith(ME, ['wss://me.example'])
    expect(paymentRequest.createNostrPaymentRequest).toHaveBeenCalledExactlyOnceWith({
      amount: 42, mints: [MINT], nostrTarget: 'nprofile1me', description: 'pizza',
    })
    expect(receiveRequest.create).toHaveBeenCalledExactlyOnceWith({
      accountId: MINT, amount: { value: 42n, unit: 'sat' }, description: 'pizza',
      ecashRequest: 'creqA-made', ecashRequestId: 'friend-1', expiresAt: NOW + PAYMENT_REQUEST.TTL_MS,
    })
    expect(messenger.sendPaymentRequest).toHaveBeenCalledExactlyOnceWith(FRIEND, 'creqA-made')
  })

  it('records the request before sending it, so a payment that comes fast has something to match', async () => {
    const order: string[] = []
    const s = setup()
    s.receiveRequest.create.mockImplementation(async () => (order.push('record'), { id: 'rr-1' }))
    s.messenger.sendPaymentRequest.mockImplementation(async () => void order.push('send'))

    await s.sender.request(FRIEND, { amount: 1, mintUrl: MINT })

    expect(order).toEqual(['record', 'send'])
  })

  it.each([[0], [-5], [1.5], [Number.MAX_SAFE_INTEGER + 1], [Number.NaN]])('refuses the amount %s without making anything', async (amount) => {
    const { sender, paymentRequest, messenger } = setup()

    expect(await sender.request(FRIEND, { amount, mintUrl: MINT })).toEqual({ ok: false, error: 'invalid-amount' })
    expect(paymentRequest.createNostrPaymentRequest).not.toHaveBeenCalled()
    expect(messenger.sendPaymentRequest).not.toHaveBeenCalled()
  })

  it.each([[''], ['mint.example'], ['ftp://mint.example'], ['https://'], ['https://a b.example']])('refuses the mint %j, which the friend would drop', async (mintUrl) => {
    const { sender, receiveRequest, messenger } = setup()

    expect(await sender.request(FRIEND, { amount: 5, mintUrl })).toEqual({ ok: false, error: 'invalid-mint' })
    expect(receiveRequest.create).not.toHaveBeenCalled()
    expect(messenger.sendPaymentRequest).not.toHaveBeenCalled()
  })

  it('cuts a long description to what the friend keeps, so the request is not over their size limit', async () => {
    const { sender, paymentRequest, receiveRequest } = setup()

    await sender.request(FRIEND, { amount: 5, mintUrl: MINT, description: 'd'.repeat(5000) })

    expect(paymentRequest.createNostrPaymentRequest.mock.calls[0][0].description).toHaveLength(PAYMENT_REQUEST_LIMITS.description)
    expect(receiveRequest.create.mock.calls[0][0].description).toHaveLength(PAYMENT_REQUEST_LIMITS.description)
  })

  it.each([[null], ['none'], ['incoming'], ['outgoing'], ['blocked']])('asks only a friend, not someone who is %s', async (state) => {
    const { sender, receiveRequest, messenger } = setup({ state })

    expect(await sender.request(FRIEND, { amount: 5, mintUrl: MINT })).toEqual({ ok: false, error: 'not-friend' })
    expect(receiveRequest.create).not.toHaveBeenCalled()
    expect(messenger.sendPaymentRequest).not.toHaveBeenCalled()
  })

  it.each([['no key', null], ['no relays', { pubkey: ME, relays: [] }]])('does not ask when I have %s, since nothing could come back', async (_n, identity) => {
    const { sender, receiveRequest } = setup({ identity })

    expect(await sender.request(FRIEND, { amount: 5, mintUrl: MINT })).toEqual({ ok: false, error: 'no-identity' })
    expect(receiveRequest.create).not.toHaveBeenCalled()
  })

  it('leaves nothing waiting when the message cannot be sent', async () => {
    const { sender, receiveRequest } = setup({ sendFails: true })

    expect(await sender.request(FRIEND, { amount: 5, mintUrl: MINT })).toEqual({ ok: false, error: 'not-delivered' })
    expect(receiveRequest.cancel).toHaveBeenCalledExactlyOnceWith('rr-1')
  })

  it('still reports not delivered when taking the record back fails too', async () => {
    const { sender, receiveRequest } = setup({ sendFails: true })
    receiveRequest.cancel.mockRejectedValue(new Error('disk'))

    expect(await sender.request(FRIEND, { amount: 5, mintUrl: MINT })).toEqual({ ok: false, error: 'not-delivered' })
  })

  it('sends nothing when the request could not be recorded', async () => {
    const { sender, receiveRequest, messenger } = setup()
    receiveRequest.create.mockRejectedValue(new Error('disk'))

    await expect(sender.request(FRIEND, { amount: 5, mintUrl: MINT })).rejects.toThrow('disk')
    expect(messenger.sendPaymentRequest).not.toHaveBeenCalled()
  })
})
