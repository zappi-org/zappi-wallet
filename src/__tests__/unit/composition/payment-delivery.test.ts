import { describe, expect, it, vi } from 'vitest'
import { PaymentDelivery } from '@/composition/payment-delivery'
import type { ParsedCashuRequest } from '@/core/domain/input-types'
import type { OutgoingPaymentTransport } from '@/core/ports/driven/outgoing-payment-transport.port'

const decodeToken = vi.fn().mockResolvedValue({
  mint: 'https://mint.test',
  unit: 'sat',
  proofs: [],
})

function makeRequest(overrides: Partial<ParsedCashuRequest> = {}): ParsedCashuRequest {
  return {
    id: 'req-1',
    unit: 'sat',
    mints: ['https://mint.test'],
    transports: [],
    hasNostrTransport: false,
    hasPostTransport: false,
    ...overrides,
  }
}

describe('PaymentDelivery', () => {
  it('delivers over nostr when the request names a nostr transport', async () => {
    const transport: OutgoingPaymentTransport = {
      send: vi.fn().mockResolvedValue({ success: true }),
    }
    const delivery = new PaymentDelivery(transport, decodeToken)

    const result = await delivery.deliverToken({
      token: 'cashuAtoken',
      parsedRequest: makeRequest({
        transports: [{ type: 'nostr', target: 'nprofile1abc' }],
        hasNostrTransport: true,
        nostrTarget: 'nprofile1abc',
      }),
    })

    expect(result).toEqual({ success: true, transportUsed: 'nostr' })
    expect(transport.send).toHaveBeenCalledWith(expect.objectContaining({
      recipientPubkey: 'nprofile1abc',
      token: 'cashuAtoken',
    }))
  })

  it('reports failure when the nostr transport could not reach the payee', async () => {
    const transport: OutgoingPaymentTransport = {
      send: vi.fn().mockResolvedValue({ success: false, error: 'No relays available' }),
    }
    const delivery = new PaymentDelivery(transport, decodeToken)

    const result = await delivery.deliverToken({
      token: 'cashuAtoken',
      parsedRequest: makeRequest({
        transports: [{ type: 'nostr', target: 'nprofile1abc' }],
        hasNostrTransport: true,
        nostrTarget: 'nprofile1abc',
      }),
    })

    expect(result).toEqual({ success: false, transportUsed: 'none' })
  })

  // A "sent" receipt for a token nobody received is the worst outcome: the funds
  // stay committed while the UI says the payment went through.
  it('reports failure for a request that declares no usable transport', async () => {
    const transport: OutgoingPaymentTransport = { send: vi.fn() }
    const delivery = new PaymentDelivery(transport, decodeToken)

    const result = await delivery.deliverToken({
      token: 'cashuAtoken',
      parsedRequest: makeRequest(),
    })

    expect(result).toEqual({ success: false, transportUsed: 'none' })
    expect(transport.send).not.toHaveBeenCalled()
  })

  it('treats a bearer token with no request as delivered — the sender hands it over', async () => {
    const transport: OutgoingPaymentTransport = { send: vi.fn() }
    const delivery = new PaymentDelivery(transport, decodeToken)

    const result = await delivery.deliverToken({ token: 'cashuAtoken' })

    expect(result).toEqual({ success: true, transportUsed: 'none' })
    expect(transport.send).not.toHaveBeenCalled()
  })

  describe('telling a listener a request was paid', () => {
    const nostrRequest = (over: Partial<ParsedCashuRequest> = {}) =>
      makeRequest({ transports: [{ type: 'nostr', target: 'nprofile1abc' }], hasNostrTransport: true, nostrTarget: 'nprofile1abc', ...over })
    const settle = () => new Promise((r) => setTimeout(r, 0))

    it('says who was paid and which request, once the token is delivered over nostr', async () => {
      const listener = vi.fn()
      const delivery = new PaymentDelivery({ send: vi.fn().mockResolvedValue({ success: true }) }, decodeToken, listener)

      await delivery.deliverToken({ token: 't', parsedRequest: nostrRequest() })
      await settle()

      expect(listener).toHaveBeenCalledExactlyOnceWith({ recipient: 'nprofile1abc', requestId: 'req-1' })
    })

    it('says nothing when the delivery failed', async () => {
      const listener = vi.fn()
      const delivery = new PaymentDelivery({ send: vi.fn().mockResolvedValue({ success: false }) }, decodeToken, listener)

      await delivery.deliverToken({ token: 't', parsedRequest: nostrRequest() })
      await settle()

      expect(listener).not.toHaveBeenCalled()
    })

    it('says nothing when a token went out with no request', async () => {
      const listener = vi.fn()
      const delivery = new PaymentDelivery({ send: vi.fn() }, decodeToken, listener)

      await delivery.deliverToken({ token: 't', parsedRequest: undefined })
      await settle()

      expect(listener).not.toHaveBeenCalled()
    })

    it('says nothing for a request with no id', async () => {
      const listener = vi.fn()
      const delivery = new PaymentDelivery({ send: vi.fn().mockResolvedValue({ success: true }) }, decodeToken, listener)

      await delivery.deliverToken({ token: 't', parsedRequest: nostrRequest({ id: '' }) })
      await settle()

      expect(listener).not.toHaveBeenCalled()
    })

    it.each([
      ['throws', () => { throw new Error('boom') }],
      ['rejects', () => Promise.reject(new Error('boom'))],
    ])('still reports the payment as sent when the listener %s', async (_name, listener) => {
      const delivery = new PaymentDelivery({ send: vi.fn().mockResolvedValue({ success: true }) }, decodeToken, listener)

      expect(await delivery.deliverToken({ token: 't', parsedRequest: nostrRequest() })).toEqual({ success: true, transportUsed: 'nostr' })
      await settle()
    })
  })
})
