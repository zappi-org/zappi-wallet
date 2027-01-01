import { describe, expect, it } from 'vitest'
import { parseGiftWrapTokenContent } from '@/core/domain/gift-wrap-token'

const RAW = 'cashuAeyJ0b2tlbiI6W119'

describe('parseGiftWrapTokenContent: which request id the sender wrote', () => {
  it('a bare token carries none, even when the open request id is stamped on it', () => {
    const candidate = parseGiftWrapTokenContent(RAW, 'evt-1', { pendingRequestId: 'wallet-open' })
    expect(candidate).toMatchObject({ requestId: 'wallet-open' })
    expect(candidate).not.toHaveProperty('senderRequestId', 'wallet-open')
    expect((candidate as { senderRequestId?: string }).senderRequestId).toBeUndefined()
  })

  it('a payment message names its request id itself', () => {
    const nut18 = parseGiftWrapTokenContent(JSON.stringify({ type: 'cashu_token', token: RAW, request_id: 'wallet-a' }), 'evt-2')
    expect(nut18).toMatchObject({ requestId: 'wallet-a', senderRequestId: 'wallet-a' })

    const json = parseGiftWrapTokenContent(JSON.stringify({ id: 'wallet-b', mint: 'https://m', proofs: [{ amount: 1, id: 'k', secret: 's', C: 'c' }] }), 'evt-3')
    expect(json).toMatchObject({ requestId: 'wallet-b', senderRequestId: 'wallet-b' })
  })

  it('the open request id on screen does not replace the one the sender wrote', () => {
    const candidate = parseGiftWrapTokenContent(JSON.stringify({ type: 'cashu_token', token: RAW, request_id: 'wallet-a' }), 'evt-4', { pendingRequestId: 'wallet-open' })
    expect(candidate).toMatchObject({ requestId: 'wallet-a', senderRequestId: 'wallet-a' })
  })

  it.each([
    ['a number', 7],
    ['a boolean', true],
    ['an object', {}],
    ['an empty string', ''],
    ['a very long string', 'x'.repeat(65)],
  ])('an id that is %s is not taken as the sender request id', (_label, value) => {
    const candidate = parseGiftWrapTokenContent(JSON.stringify({ type: 'cashu_token', token: RAW, request_id: value }), 'evt-5')
    expect((candidate as { senderRequestId?: string }).senderRequestId).toBeUndefined()
    // Nothing else reads it as an id either: a stored review later looks the request up by it.
    expect((candidate as { requestId?: string }).requestId).toBeUndefined()
    expect(typeof (candidate as { txId: string }).txId).toBe('string')
    expect((candidate as { txId: string }).txId).toBe('nut18-evt-5')
  })
})
