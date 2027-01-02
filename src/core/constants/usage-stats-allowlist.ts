/**
 * Usage statistics: closed allowlists, event shape and validation.
 *
 * Pure (no I/O). This is the ONE module the server mirrors; keep it free of
 * anything that cannot be copied verbatim. Invalid values drop the whole
 * event; nothing is ever coerced.
 *
 * The summary type has no field for amounts, addresses, mint URLs, invoices,
 * keys, error text, balances or unlock/PIN data, and `validateUsageEvent`
 * rejects any extra key.
 */
import type { ErrorCode } from '@/core/errors/codes'

export const USAGE_FLOW_STEPS = {
  onboarding: ['welcome', 'mnemonic', 'pin', 'pin-confirm', 'recovering'],
  send: ['destination', 'amount', 'confirm', 'sending', 'complete', 'created'],
  receive: ['redeem', 'amount', 'request', 'received', 'redeem-confirm-trusted', 'redeem-confirm-untrusted'],
  swap_out: ['provider', 'amount', 'confirm', 'progress'],
  add_mint: ['validating', 'adding', 'restoring'],
} as const

export type UsageFlow = keyof typeof USAGE_FLOW_STEPS
export type UsageStep = (typeof USAGE_FLOW_STEPS)[UsageFlow][number]

export const USAGE_FLOWS = Object.keys(USAGE_FLOW_STEPS) as UsageFlow[]
export const USAGE_OUTCOMES = ['ok', 'fail', 'abandon'] as const
export type UsageOutcome = (typeof USAGE_OUTCOMES)[number]

export const USAGE_DURATIONS = ['<3s', '3-10s', '10-30s', '>30s'] as const
export type UsageDuration = (typeof USAGE_DURATIONS)[number]

export const USAGE_CHANNELS = ['production', 'staging', 'nightly', 'dev'] as const
export type UsageChannel = (typeof USAGE_CHANNELS)[number]

export const USAGE_PLATFORMS = ['ios', 'android', 'desktop', 'other'] as const
export type UsagePlatform = (typeof USAGE_PLATFORMS)[number]

/** Security-related codes are never collected: a flow failing with one produces no event. */
export const USAGE_SECURITY_ERROR_CODES = [
  'UNLOCK_FAILED',
  'INVALID_PASSWORD',
  'INVALID_MNEMONIC',
  'NO_WALLET',
  'CREATE_WALLET_FAILED',
  'CHANGE_PASSWORD_FAILED',
  'GET_MNEMONIC_FAILED',
  'VERIFY_FAILED',
  'ENCRYPTION_FAILED',
  'DECRYPTION_FAILED',
] as const satisfies readonly ErrorCode[]

type SecurityErrorCode = (typeof USAGE_SECURITY_ERROR_CODES)[number]
export type UsageErrorCode = Exclude<ErrorCode, SecurityErrorCode>

/** Exhaustive over `ErrorCode`: adding a code without listing it here fails to compile. */
const ALL_ERROR_CODES: Record<ErrorCode, true> = {
  TOKEN_SPENT: true, INSUFFICIENT_BALANCE: true, MINT_CONNECTION: true, KEYSET_SYNC_FAILED: true,
  MINT_ERROR: true, INVALID_TOKEN: true, INVALID_PROOF: true, QUOTE_NOT_FOUND: true,
  QUOTE_EXPIRED: true, P2PK_UNLOCK_FAILED: true, REDEEM_FEE_TOO_HIGH: true, SERVICE_NOT_READY: true,
  TOKEN_SPENT_BY_RECIPIENT: true, TRANSACTION_NOT_FOUND: true, TRANSFER_STATE_INVALID: true,
  INVALID_INVOICE: true, INVOICE_EXPIRED: true, LIGHTNING_ROUTING: true, LIGHTNING_PAYMENT: true,
  INVALID_MNEMONIC: true, INVALID_PASSWORD: true, NO_WALLET: true, CREATE_WALLET_FAILED: true,
  UNLOCK_FAILED: true, CHANGE_PASSWORD_FAILED: true, GET_MNEMONIC_FAILED: true, VERIFY_FAILED: true,
  ENCRYPTION_FAILED: true, DECRYPTION_FAILED: true, RELAY_CONNECTION: true, NO_RELAYS: true, EVENT_PUBLISH_FAILED: true,
  EVENT_NOT_FOUND: true, MESSAGE_DECRYPTION_FAILED: true, NIP05_LOOKUP_FAILED: true,
  INVALID_SIGNATURE: true, ZAPPI_LINK_REGISTRATION_FAILED: true, ZAPPI_LINK_NOT_FOUND: true,
  ZAPPI_LINK_API_ERROR: true, NPUBCASH_AUTH_FAILED: true, NPUBCASH_API_ERROR: true,
  NPUBCASH_USERNAME_TAKEN: true, NPUBCASH_PAYMENT_REQUIRED: true, MINT_UNREACHABLE: true,
  MODULE_NOT_FOUND: true, ADAPTER_NOT_FOUND: true, INVALID_DESTINATION: true, UNRECOGNIZED_INPUT: true,
  RECEIVE_REQUEST_INVALID: true, PAYMENT_DELIVERY_FAILED: true, FUNDING_REQUIRED: true,
  AMOUNT_TOO_SMALL: true, AMOUNT_TOO_LARGE: true, NFC_UNAVAILABLE: true, NFC_WRITE_FAILED: true,
  SWAP_FAILED: true, SWAP_OUT_UNAVAILABLE: true, SWAP_OUT_AMOUNT_OUT_OF_RANGE: true,
  SWAP_OUT_INVALID_DESTINATION: true, SWAP_OUT_PROVIDER_REJECTED: true,
  SWAP_OUT_PROVIDER_UNREACHABLE: true, SWAP_OUT_QUOTE_EXPIRED: true, SWAP_OUT_OFFER_UNAVAILABLE: true,
  SWAP_OUT_ACTIVE: true, LNURL_PARSE_FAILED: true, WITHDRAW_FAILED: true, AUTH_FAILED: true,
  SUPPORT_TICKET_RESOLVED: true, NETWORK_ERROR: true, TIMEOUT: true, UNKNOWN: true,
}

const SECURITY_SET: ReadonlySet<string> = new Set(USAGE_SECURITY_ERROR_CODES)

export const USAGE_ERROR_CODES = (Object.keys(ALL_ERROR_CODES) as ErrorCode[]).filter(
  (c): c is UsageErrorCode => !SECURITY_SET.has(c),
)

export const USAGE_BATCH_MAX_EVENTS = 20
export const USAGE_BATCH_MAX_BYTES = 4096

/** One summary per flow attempt. Exactly these keys on the wire, in this order. */
export interface UsageEvent {
  flow: UsageFlow
  step: UsageStep
  outcome: UsageOutcome
  errorCode?: UsageErrorCode
  duration: UsageDuration
}

export const USAGE_EVENT_KEYS = ['flow', 'step', 'outcome', 'errorCode', 'duration'] as const

/** First 7 hex chars of the git commit the app was built from. Absent when unknown. */
export const USAGE_BUILD_RE = /^[0-9a-f]{7}$/

export interface UsageAppInfo {
  version: string
  channel: UsageChannel
  platform: UsagePlatform
  standalone: boolean
  /** Optional: omitted for builds without git information. */
  build?: string
}

export interface UsageBatch {
  v: 1
  events: UsageEvent[]
  app: UsageAppInfo
}

const has = (list: readonly string[], v: unknown): v is string => typeof v === 'string' && list.includes(v)

export function isSecurityErrorCode(code: unknown): boolean {
  return typeof code === 'string' && SECURITY_SET.has(code)
}

export function isUsageStep(flow: unknown, step: unknown): boolean {
  return has(USAGE_FLOWS, flow) && has(USAGE_FLOW_STEPS[flow as UsageFlow], step)
}

/** Monotonic elapsed milliseconds in, coarse bucket out. 3000ms is "3-10s"; 30000ms is ">30s". */
export function bucketDuration(elapsedMs: number): UsageDuration | null {
  if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0) return null
  if (elapsedMs < 3000) return '<3s'
  if (elapsedMs < 10000) return '3-10s'
  if (elapsedMs < 30000) return '10-30s'
  return '>30s'
}

/** Returns a clean copy, or null if anything is off (unknown key, bad value, errorCode without fail). */
export function validateUsageEvent(input: unknown): UsageEvent | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null
  const e = input as Record<string, unknown>
  for (const k of Object.keys(e)) if (!(USAGE_EVENT_KEYS as readonly string[]).includes(k)) return null
  if (!has(USAGE_FLOWS, e.flow) || !isUsageStep(e.flow, e.step)) return null
  if (!has(USAGE_OUTCOMES, e.outcome) || !has(USAGE_DURATIONS, e.duration)) return null
  const out: UsageEvent = {
    flow: e.flow as UsageFlow,
    step: e.step as UsageStep,
    outcome: e.outcome as UsageOutcome,
    duration: e.duration as UsageDuration,
  }
  if (e.errorCode !== undefined) {
    if (e.outcome !== 'fail' || !has(USAGE_ERROR_CODES, e.errorCode)) return null
    out.errorCode = e.errorCode as UsageErrorCode
  }
  // Fixed key order on the wire.
  return out.errorCode === undefined
    ? { flow: out.flow, step: out.step, outcome: out.outcome, duration: out.duration }
    : { flow: out.flow, step: out.step, outcome: out.outcome, errorCode: out.errorCode, duration: out.duration }
}

export function validateUsageApp(input: unknown): UsageAppInfo | null {
  if (typeof input !== 'object' || input === null) return null
  const a = input as Record<string, unknown>
  const keys = Object.keys(a)
  const hasBuild = 'build' in a
  if (keys.length !== (hasBuild ? 5 : 4)) return null
  if (hasBuild && (typeof a.build !== 'string' || !USAGE_BUILD_RE.test(a.build))) return null
  if (typeof a.version !== 'string' || !/^[0-9A-Za-z.+-]{1,32}$/.test(a.version)) return null
  if (!has(USAGE_CHANNELS, a.channel) || !has(USAGE_PLATFORMS, a.platform)) return null
  if (typeof a.standalone !== 'boolean') return null
  const out: UsageAppInfo = { version: a.version, channel: a.channel as UsageChannel, platform: a.platform as UsagePlatform, standalone: a.standalone }
  return hasBuild ? { ...out, build: a.build as string } : out
}

/**
 * Serialize at most 20 events within 4KB, dropping the oldest first.
 * Returns null when there is nothing valid to send.
 */
export function buildUsageBatchBody(events: readonly UsageEvent[], app: UsageAppInfo): string | null {
  const validApp = validateUsageApp(app)
  if (!validApp) return null
  const valid = events.map(validateUsageEvent).filter((e): e is UsageEvent => e !== null)
  let kept = valid.slice(-USAGE_BATCH_MAX_EVENTS)
  while (kept.length > 0) {
    const body = JSON.stringify({ v: 1, events: kept, app: validApp } satisfies UsageBatch)
    // All emitted characters are ASCII (closed allowlists + a restricted version), so length == bytes.
    if (body.length <= USAGE_BATCH_MAX_BYTES) return body
    kept = kept.slice(1)
  }
  return null
}
