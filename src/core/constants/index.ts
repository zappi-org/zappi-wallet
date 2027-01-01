/**
 * Default mints
 */
export const DEFAULT_MINTS = [
  'https://mint.bitcoinhanbit.org',
] as const

/**
 * Default relays
 */
export const DEFAULT_RELAYS = [
  'wss://nos.lol',
  'wss://bitcoiner.social',
  'wss://inbox.azzamo.net',
] as const

/**
 * ZS (Zap Server) domain for NIP-05 relay lookup
 * TODO: Replace with actual ZS domain when ready
 * Set to empty string to skip ZS lookup and use DEFAULT_RELAYS
 */
export const ZS_DOMAIN = ''

/**
 * Relays that keep people's relay lists (10002, 10050) so a stranger can be found when our relays do not overlap.
 */
export const DISCOVERY_RELAYS = ['wss://purplepag.es'] as const

/**
 * Nostr event kinds
 */
export const NOSTR_KINDS = {
  PROFILE: 0,
  TEXT_NOTE: 1,
  NIP98_AUTH: 27235,
  PARAMETERIZED_REPLACEABLE: 30078,
  ACCOUNT_BACKUP: 30470, // parameterized replaceable: the encrypted contacts + relations backup
  RELAY_LIST: 10002,
  DM_RELAY_LIST: 10050, // NIP-17 DM Relay List
  NUTZAP_INFO: 10019,
  GIFT_WRAP: 1059,
  PRIVATE_DM: 14,
  // Rumor kinds inside a gift wrap, one per friend message.
  FRIEND_REQUEST: 14470,
  CONTACT_CARD: 14471,
  PUSH_TRIGGER: 14472,
  CARD_REQUEST: 14473,
  /** A friend asks me to pay: the rumor holds one NUT-18 payment request (creq). */
  PAYMENT_REQUEST: 14474,
} as const

/**
 * Zappi Link service configuration
 */
export const ZAPPI_LINK_URL = 'https://link.zappi.space'
export const ZAPPI_LINK_DOMAIN = 'zappi.space'

export const NPUBCASH_URL = import.meta.env.VITE_NPUBCASH_URL || 'http://127.0.0.1:8000'
export const NPUBCASH_DOMAIN = new URL(NPUBCASH_URL).hostname

/**
 * Timeout configurations (in milliseconds)
 */
export const TIMEOUTS = {
  /** Relay WebSocket connection timeout */
  RELAY_CONNECTION: 5000,
  /** Mint API request timeout */
  MINT_REQUEST: 10000,
  /** Mint quote polling interval */
  MINT_QUOTE_POLL: 8000,
  /** Watcher initialization timeout */
  WATCHER_INIT: 5000,
  /** Minimum interval between state reconstructions */
  MIN_RECONSTRUCTION_INTERVAL: 60000,
  /** Buffer for event recovery (2 days in seconds) */
  RECOVERY_BUFFER_SECONDS: 2 * 24 * 60 * 60,
} as const

/**
 * Auto-lock configurations
 */
export const AUTO_LOCK = {
  /** Fixed idle timeout in minutes (no user-facing knob) */
  TIMEOUT_MINUTES: 5,
  /** Maximum failed password attempts before lockout */
  MAX_FAILED_ATTEMPTS: 5,
  /** Lockout duration in minutes */
  LOCKOUT_DURATION_MINUTES: 15,
} as const

/**
 * Retry configurations
 */
export const RETRY = {
  /** Initial retry delay in milliseconds */
  INITIAL_DELAY: 30000,
  /** Maximum retry delay in milliseconds */
  MAX_DELAY: 300000,
  /** Exponential backoff multiplier */
  BACKOFF_MULTIPLIER: 2,
  /** Maximum number of retry attempts */
  MAX_ATTEMPTS: 10,
} as const

/**
 * Animation durations (in milliseconds)
 */
export const ANIMATIONS = {
  /** Success feedback duration */
  SUCCESS_FEEDBACK: 1500,
  /** Toast display duration */
  TOAST_DURATION: 3000,
  /** Modal transition duration */
  MODAL_TRANSITION: 200,
} as const

/**
 * Storage keys
 */
export const STORAGE_KEYS = {
  ENCRYPTED_MNEMONIC: 'zappi_encrypted_mnemonic',
  SETTINGS: 'zappi_settings',
  LOCK_STATE: 'zappi_lock_state',
  LAST_BACKGROUND_TIME: 'zappi_last_background_time',
  /** Foreground-liveness heartbeat (written by bootstrap, cleared on logout) */
  LAST_ALIVE: 'zappi_last_alive_at',
  /** Per-account my-address display cache (ui/utils/my-address-cache); keys are
      `zappi-myaddress-cache:<nostrPubkey>` so one account never shows another's
      address, and logout can erase every account's entry by prefix. */
  MYADDRESS_CACHE: 'zappi-myaddress-cache',
} as const

/**
 * Database name and version
 */
export const DATABASE = {
  NAME: 'zappi_wallet_db',
  // v20: added netCounters table (production aggregate counters)
  // v21: added giftwrapCursors table (gift wrap since cursor)
  // v22: added incomingReviews table (persist untrusted-mint incoming reviews:
  //      an in-memory queue loses tokens on refresh)
  // v23: dropped legacy proofs table (leftover after coco migration. Real-fund proofs
  //      live in the coco DB, and this table had no read/write code, so the data itself
  //      was removable. Surviving tables pass the schema diff losslessly)
  // v24: added paymentAliasProcessedQuotes table (npubcash payment alias dedup)
  // v25: added lightningReceiptCursors table (npubcash paid-quote cursor)
  // v26: added paymentAliasPendingQuotes table (npubcash paid-quote retry persistence)
  // v27: contacts rows hold addresses[] (was one address + addressType); migrated one row to one contact
  // v28: added relations table (friend state per Nostr identity)
  // v29: contacts carry version + changeId; a deleted contact stays as a mark (for backup merge)
  // v30: added friendCards table (the latest contact card each friend sent)
  // v31: added friendPaymentRequests table (payment requests friends sent me)
  // v32: added incomingReviewHistory table (a received or deleted review stays as a record, token removed)
  VERSION: 32,
} as const

/**
 * Tokens waiting for the user's say
 */
export const INCOMING_REVIEW = {
  /** Most tokens left waiting; past it the oldest waiting ones are deleted. A held token is not counted. */
  WAITING_LIMIT: 500,
} as const

/**
 * Friend relations
 */
export const RELATION = {
  /** A friend request nobody answered, sent or received, ends after this long (7 days). */
  REQUEST_TTL_MS: 7 * 24 * 60 * 60 * 1000,
  /** Most requests waiting in the inbox; past it new ones are not kept. */
  INBOX_LIMIT: 200,
} as const

/**
 * Payment requests friends send me
 */
export const PAYMENT_REQUEST = {
  /** A request nobody paid or declined ends after this long, counted from when it was sent (7 days). */
  TTL_MS: 7 * 24 * 60 * 60 * 1000,
  /** Most requests one friend may have waiting; past it their new ones are not kept. */
  PENDING_PER_FRIEND: 20,
} as const

/**
 * Exchange rate configurations
 */
export const EXCHANGE_RATE = {
  /** Minimum interval between API calls (60 seconds) */
  THROTTLE_MS: 60_000,
  /** Rate considered stale after 5 minutes (triggers background refresh) */
  STALE_MS: 5 * 60_000,
  /** API request timeout */
  FETCH_TIMEOUT: 10_000,
} as const

/**
 * NIP-06 derivation path for Nostr keys
 */
export const NIP06_DERIVATION_PATH = "m/44'/1237'/0'/0/0"

/**
 * Cashu unit
 */
export const CASHU_UNIT = 'sat' as const

/**
 * Limits for mints and relays
 */
export const LIMITS = {
  /** Maximum number of relays */
  MAX_RELAYS: 5,
  /** Minimum number of relays */
  MIN_RELAYS: 2,
  /** Minimum number of mints */
  MIN_MINTS: 1,
  /** Maximum address book display name length */
  MAX_CONTACT_NAME_LENGTH: 30,
  /** Maximum custom mint card name length */
  MAX_MINT_NAME_LENGTH: 20,
} as const

export { FIAT_CURRENCIES } from './fiat'
export { NUT_NAMES, getNutName, getSupportedNuts } from './nuts'
