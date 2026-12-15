import { BaseError } from './base'

/**
 * The account cannot receive onchain deposits
 */
export class OnchainReceiveUnsupportedError extends BaseError {
  readonly code = 'ONCHAIN_RECEIVE_UNSUPPORTED' as const
  readonly isRetryable = false

  constructor(message = 'Onchain receive is not supported for this account', cause?: unknown) {
    super(message, cause)
  }
}

/**
 * The requested onchain receive amount is not a usable satoshi value
 */
export class OnchainReceiveInvalidAmountError extends BaseError {
  readonly code = 'ONCHAIN_RECEIVE_INVALID_AMOUNT' as const
  readonly isRetryable = false

  constructor(message = 'Invalid onchain receive amount', cause?: unknown) {
    super(message, cause)
  }
}

/**
 * The backend handed out a deposit address we cannot use (garbage, wrong network, unsupported type)
 */
export class OnchainDepositAddressInvalidError extends BaseError {
  readonly code = 'ONCHAIN_DEPOSIT_ADDRESS_INVALID' as const
  readonly isRetryable = false

  constructor(message = 'Backend returned an unusable onchain deposit address', cause?: unknown) {
    super(message, cause)
  }
}

/**
 * The account cannot send onchain payments
 */
export class OnchainSendUnsupportedError extends BaseError {
  readonly code = 'ONCHAIN_SEND_UNSUPPORTED' as const
  readonly isRetryable = false

  constructor(message = 'Onchain send is not supported for this account', cause?: unknown) {
    super(message, cause)
  }
}

/**
 * The onchain send request is unusable (bad amount, empty address, unknown fee, duplicate send)
 */
export class OnchainSendInvalidRequestError extends BaseError {
  readonly code = 'ONCHAIN_SEND_INVALID_REQUEST' as const
  readonly isRetryable = false

  constructor(message = 'Invalid onchain send request', cause?: unknown) {
    super(message, cause)
  }
}

/**
 * The onchain send quote expired before the payment was started
 */
export class OnchainSendQuoteExpiredError extends BaseError {
  readonly code = 'ONCHAIN_SEND_QUOTE_EXPIRED' as const
  readonly isRetryable = false

  constructor(message = 'Onchain send quote has expired', cause?: unknown) {
    super(message, cause)
  }
}

/**
 * The transfer for an onchain send failed during start
 */
export class OnchainSendFailedError extends BaseError {
  readonly code = 'ONCHAIN_SEND_FAILED' as const
  readonly isRetryable = false

  constructor(
    message: string,
    public readonly transferId: string,
    cause?: unknown,
  ) {
    super(message, cause)
  }
}
