/**
 * [shell] Environment configuration. Loaded once at process start.
 */

import { DEFAULT_AUTH_MAX_SKEW_SEC } from './core.ts'
import { GIFT_WRAP_KIND, MAX_WATCHES_PER_INBOX } from 'kkachi/protocol'

export type VapidConfig = {
  publicKey: string
  privateKey: string
  subject: string
}

/** The v3 trigger path: the server's own Nostr key, and how it treats what arrives for that key. */
export type TriggerConfig = {
  /** 64 hex. Opens push targets and the gift wraps addressed to the server. */
  secretKey: string
  /** How far back the first subscription asks, in seconds; a trigger older than this is not worth waking a device for. */
  backfillSec: number
  /** A trigger dated more than this many seconds ago is refused (a stored wrap replayed later). */
  maxAgeSec: number
  /** How long a push service may hold a push for a device that is off. */
  ttlSec: number
  /** Cap on triggers handled at all, whoever sent them. */
  rateBurst: number
  rateRefillPerMin: number
  /** Push service hosts allowed besides the built-in ones. */
  extraEndpointHosts: string[]
}

export type TlsConfig = {
  /** PEM file paths. Enables HTTPS (needed when the PWA dev server is HTTPS: mixed content). */
  certFile: string
  keyFile: string
}

export type Config = {
  port: number
  /** Public origin used to canonicalize NIP-98 `u` when behind a proxy. */
  publicUrl?: string
  /** Allowed browser CORS origins (comma-separated `CORS_ORIGIN`). `*` allows any. */
  corsOrigins: string[]
  /** Optional TLS for local HTTPS dev. */
  tls?: TlsConfig
  relays: string[]
  /** Unset: triggers are off and the server only polls. */
  trigger?: TriggerConfig
  vapid: VapidConfig
  /** Persistence: undefined = in-memory, `sqlite:...` = SQLite, `postgres://` = Postgres. */
  databaseUrl?: string
  pollBaseMs: number
  pollSpreadMs: number
  /**
   * Lookback window per poll. NIP-59/17 randomize gift-wrap created_at up to 2
   * days into the past, so created_at cannot be used as an incrementing cursor.
   * Every poll rescans this window and dedups by event id.
   */
  pollLookbackSec: number
  pollLimit: number
  pollMaxPages: number
  /** Global cap on collected events per tick across relays. */
  pollMaxEvents: number
  /** Per-relay query timeout (ms). Bounds a hung relay. */
  relayTimeoutMs: number
  /**
   * Event kinds subscribers may register. Mandatory whitelist (no "all").
   * `ALLOWED_KINDS` env, comma-separated; default `[1059]` (gift-wrap only).
   */
  allowedKinds: number[]
  maxPTags: number
  authMaxSkewSec: number
  /** Outbound push token bucket, per target (inboxPub). Relay-injection defense. */
  pushRateBurst: number
  pushRateRefillPerMin: number
  /** Inbound API token bucket, per signer (inboxPub). Server self-protection. */
  apiRateBurst: number
  apiRateRefillPerMin: number
  /** Hard cap on stored subscriptions (registry memory DoS guard). */
  maxSubs: number
  /** Esplora-compatible API the chain watches query (mempool.space by default). */
  chainApiUrl: string
  chainTimeoutMs: number
  /** Chain watch poll interval (base +/- spread jitter). */
  watchPollBaseMs: number
  watchPollSpreadMs: number
  /** Live chain watches one inbox may hold. */
  maxWatchesPerInbox: number
}

const TWO_DAYS_SEC = 2 * 24 * 60 * 60

function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

/** ALLOWED_KINDS: comma-separated positive integers; unset/empty/garbage → [1059]. */
function parseAllowedKinds(value: string | undefined): number[] {
  const kinds = splitList(value)
    .map(Number)
    .filter((k) => Number.isInteger(k) && k > 0)
  return kinds.length > 0 ? [...new Set(kinds)] : [GIFT_WRAP_KIND]
}

/** A number from the environment that must be finite and above `min`: a typo stops the server instead of quietly turning a limit off. */
function triggerNumber(env: Record<string, string | undefined>, name: string, fallback: number, min = 0): number {
  const raw = env[name]?.trim()
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isFinite(n) || n < min) throw new Error(`${name} must be a number of at least ${min}`)
  return n
}

function loadTrigger(env: Record<string, string | undefined>, pollLookbackSec: number): TriggerConfig | undefined {
  const secretKey = env.SERVER_SECRET_KEY?.trim().toLowerCase()
  if (!secretKey) return undefined
  // A server that was meant to take triggers and quietly does not would look healthy: stop instead.
  if (!/^[0-9a-f]{64}$/.test(secretKey)) throw new Error('SERVER_SECRET_KEY must be 64 hex characters')
  const maxAgeSec = triggerNumber(env, 'TRIGGER_MAX_AGE_SEC', 600, 1)
  // Seen ids are pruned after the poll lookback; a trigger that can outlive its id could be replayed.
  if (maxAgeSec >= pollLookbackSec) throw new Error('TRIGGER_MAX_AGE_SEC must be shorter than POLL_LOOKBACK_SEC')
  return {
    secretKey,
    backfillSec: triggerNumber(env, 'TRIGGER_BACKFILL_SEC', 300, 1),
    maxAgeSec,
    ttlSec: triggerNumber(env, 'TRIGGER_TTL_SEC', 3600, 0),
    rateBurst: triggerNumber(env, 'TRIGGER_RATE_BURST', 200, 1),
    rateRefillPerMin: triggerNumber(env, 'TRIGGER_RATE_REFILL_PER_MIN', 6000, 0),
    extraEndpointHosts: splitList(env.PUSH_ENDPOINT_HOSTS).map((h) => h.toLowerCase()),
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const vapid = {
    publicKey: env.VAPID_PUBLIC_KEY ?? '',
    privateKey: env.VAPID_PRIVATE_KEY ?? '',
    subject: env.VAPID_SUBJECT ?? 'mailto:admin@localhost',
  }
  const relays = splitList(env.RELAYS)
  const pollLookbackSec = Number(env.POLL_LOOKBACK_SEC ?? TWO_DAYS_SEC + 6 * 3600)
  const pollBaseMs = Number(env.POLL_BASE_MS ?? 60_000)
  // spread must not exceed base, or jitter goes negative (setTimeout clamps to
  // 1ms -> tight polling loop).
  const pollSpreadMs = Math.min(Number(env.POLL_SPREAD_MS ?? 15_000), pollBaseMs)
  const watchPollBaseMs = Number(env.WATCH_POLL_BASE_MS ?? 30_000)
  const watchPollSpreadMs = Math.min(Number(env.WATCH_POLL_SPREAD_MS ?? 10_000), watchPollBaseMs)
  return {
    port: Number(env.PORT ?? 8787),
    publicUrl: env.PUBLIC_URL,
    corsOrigins: splitList(env.CORS_ORIGIN),
    tls:
      env.TLS_CERT && env.TLS_KEY
        ? { certFile: env.TLS_CERT, keyFile: env.TLS_KEY }
        : undefined,
    relays: relays.length > 0 ? relays : ['ws://localhost:4444/relay'],
    trigger: loadTrigger(env, pollLookbackSec),
    vapid,
    databaseUrl: env.DATABASE_URL,
    pollBaseMs,
    pollSpreadMs,
    pollLookbackSec,
    pollLimit: Number(env.POLL_LIMIT ?? 500),
    pollMaxPages: Number(env.POLL_MAX_PAGES ?? 10),
    pollMaxEvents: Number(env.POLL_MAX_EVENTS ?? 5000),
    relayTimeoutMs: Number(env.RELAY_TIMEOUT_MS ?? 10_000),
    allowedKinds: parseAllowedKinds(env.ALLOWED_KINDS),
    maxPTags: Number(env.MAX_P_TAGS ?? 10),
    authMaxSkewSec: Number(env.AUTH_MAX_SKEW_SEC ?? DEFAULT_AUTH_MAX_SKEW_SEC),
    pushRateBurst: Number(env.PUSH_RATE_BURST ?? 5),
    pushRateRefillPerMin: Number(env.PUSH_RATE_REFILL_PER_MIN ?? 5),
    apiRateBurst: Number(env.API_RATE_BURST ?? 10),
    apiRateRefillPerMin: Number(env.API_RATE_REFILL_PER_MIN ?? 10),
    maxSubs: Number(env.MAX_SUBS ?? 10_000),
    chainApiUrl: env.CHAIN_API_URL || 'https://mempool.space/api',
    chainTimeoutMs: Number(env.CHAIN_TIMEOUT_MS ?? 10_000),
    watchPollBaseMs,
    watchPollSpreadMs,
    maxWatchesPerInbox: Number(env.MAX_WATCHES_PER_INBOX ?? MAX_WATCHES_PER_INBOX),
  }
}
