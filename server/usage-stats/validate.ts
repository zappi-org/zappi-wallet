// Pure validation for POST /api/stats. No I/O, no Workers types, no logging.
import {
  USAGE_BATCH_MAX_BYTES,
  USAGE_BUILD_RE,
  USAGE_BATCH_MAX_EVENTS,
  USAGE_CHANNELS,
  USAGE_PLATFORMS,
  validateUsageEvent,
} from '../../src/core/constants/usage-stats-allowlist'

// The allowlists and the per-event rules are NOT duplicated here: they come from
// the app's single source of truth (type-only imports are erased when wrangler
// bundles this). Only server-specific rules live in this file.
export const MAX_BODY_BYTES = USAGE_BATCH_MAX_BYTES
export const MAX_EVENTS = USAGE_BATCH_MAX_EVENTS

const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/

export interface StatsEvent {
  flow: string
  step: string
  outcome: string
  errorCode: string
  duration: string
}

export interface StatsApp {
  version: string
  channel: string
  platform: string
  standalone: boolean
  /** '' when the client sent none. */
  build: string
}

export type ParseResult =
  | { ok: true; events: StatsEvent[]; app: StatsApp }
  | { ok: false }

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isOneOf(list: readonly string[], v: unknown): v is string {
  return typeof v === 'string' && list.includes(v)
}

function parseApp(raw: unknown): StatsApp | null {
  if (!isRecord(raw)) return null
  const { version, channel, platform, standalone } = raw
  if (typeof version !== 'string' || version.length > 32 || !VERSION_RE.test(version)) return null
  if (!isOneOf(USAGE_CHANNELS, channel)) return null
  if (!isOneOf(USAGE_PLATFORMS, platform)) return null
  if (typeof standalone !== 'boolean') return null
  let build = ''
  if ('build' in raw) {
    if (typeof raw.build !== 'string' || !USAGE_BUILD_RE.test(raw.build)) return null
    build = raw.build
  }
  return { version, channel, platform, standalone, build }
}

/** Returns null for an invalid event (the caller drops it). Same rules as the client. */
function parseEvent(raw: unknown): StatsEvent | null {
  const ev = validateUsageEvent(raw)
  if (!ev) return null
  return { ...ev, errorCode: ev.errorCode ?? '' }
}

export function parseStatsBody(text: string): ParseResult {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return { ok: false }
  }
  if (!isRecord(body) || body.v !== 1) return { ok: false }
  if (!Array.isArray(body.events) || body.events.length > MAX_EVENTS) return { ok: false }
  const app = parseApp(body.app)
  if (!app) return { ok: false }
  const events: StatsEvent[] = []
  for (const raw of body.events) {
    const ev = parseEvent(raw)
    if (ev) events.push(ev)
  }
  return { ok: true, events, app }
}

/** UTC date, YYYY-MM-DD. */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10)
}

export interface DataPoint {
  indexes: [string]
  blobs: string[]
  doubles: [number]
}

export function toDataPoint(ev: StatsEvent, app: StatsApp, day: string): DataPoint {
  return {
    indexes: [ev.flow],
    blobs: [
      ev.flow,
      ev.step,
      ev.outcome,
      ev.errorCode,
      ev.duration,
      app.version,
      app.channel,
      app.platform,
      app.standalone ? '1' : '0',
      day,
      app.build,
    ],
    doubles: [1],
  }
}
