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
