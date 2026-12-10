import { describe, it, expect } from 'vitest'
import {
  BaseError,
  OnchainSendUnsupportedError,
  OnchainSendInvalidRequestError,
  OnchainSendQuoteExpiredError,
} from '@/core/errors'

describe('onchain send errors', () => {
  it.each([
    ['OnchainSendUnsupportedError', OnchainSendUnsupportedError, 'ONCHAIN_SEND_UNSUPPORTED'],
    ['OnchainSendInvalidRequestError', OnchainSendInvalidRequestError, 'ONCHAIN_SEND_INVALID_REQUEST'],
    ['OnchainSendQuoteExpiredError', OnchainSendQuoteExpiredError, 'ONCHAIN_SEND_QUOTE_EXPIRED'],
  ])('%s has code %s', (name, ErrorClass, code) => {
    const error = new ErrorClass()
    expect(error).toBeInstanceOf(BaseError)
    expect(error).toBeInstanceOf(Error)
    expect(error.code).toBe(code)
    expect(error.name).toBe(name)
    expect(error.message).not.toBe('')
  })

  it.each([
    ['OnchainSendUnsupportedError', OnchainSendUnsupportedError],
    ['OnchainSendInvalidRequestError', OnchainSendInvalidRequestError],
    ['OnchainSendQuoteExpiredError', OnchainSendQuoteExpiredError],
  ])(
    '%s keeps a custom message and cause',
    (_name, ErrorClass) => {
      const cause = new Error('root')
      const error = new ErrorClass('custom message', cause)
      expect(error.message).toBe('custom message')
      expect(error.cause).toBe(cause)
    },
  )
})
