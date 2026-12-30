import { describe, expect, test } from 'bun:test'
import { loadConfig } from '../src/config.ts'

describe('loadConfig (.env driven)', () => {
  test('reads port, domain, relays, polling and store from env', () => {
    const c = loadConfig({
      PORT: '9999',
      PUBLIC_URL: 'https://push.example',
      RELAYS: 'ws://a.example, ws://b.example',
      RELAY_TIMEOUT_MS: '1234',
      POLL_LOOKBACK_SEC: '200000',
      POLL_LIMIT: '50',
      POLL_MAX_PAGES: '3',
      MAX_SUBS: '5',
      DATABASE_URL: 'sqlite::memory:',
      CORS_ORIGIN: 'https://a.example, https://b.example',
    })
    expect(c.port).toBe(9999)
    expect(c.publicUrl).toBe('https://push.example')
    expect(c.relays).toEqual(['ws://a.example', 'ws://b.example'])
    expect(c.relayTimeoutMs).toBe(1234)
    expect(c.pollLookbackSec).toBe(200000)
    expect(c.pollLimit).toBe(50)
    expect(c.pollMaxPages).toBe(3)
    expect(c.maxSubs).toBe(5)
    expect(c.databaseUrl).toBe('sqlite::memory:')
    expect(c.corsOrigins).toEqual(['https://a.example', 'https://b.example'])
  })

  test('caps poll spread at base (no negative jitter)', () => {
    const c = loadConfig({ POLL_BASE_MS: '5000', POLL_SPREAD_MS: '15000' })
    expect(c.pollBaseMs).toBe(5000)
    expect(c.pollSpreadMs).toBe(5000)
  })

  test('applies defaults when env is empty', () => {
    const c = loadConfig({})
    expect(c.port).toBe(8787)
    expect(c.publicUrl).toBeUndefined()
    expect(c.relays).toEqual(['ws://localhost:4444/relay'])
    expect(c.relayTimeoutMs).toBe(10_000)
    expect(c.pollLookbackSec).toBe(2 * 24 * 60 * 60 + 6 * 3600)
    expect(c.pollLimit).toBe(500)
    expect(c.pollMaxPages).toBe(10)
    expect(c.maxSubs).toBe(10_000)
    expect(c.databaseUrl).toBeUndefined()
    expect(c.corsOrigins).toEqual([])
    expect(c.allowedKinds).toEqual([1059])
  })

  test('parses ALLOWED_KINDS, drops garbage, falls back to 1059 when empty', () => {
    expect(loadConfig({ ALLOWED_KINDS: '1, 7, 1059, 1' }).allowedKinds).toEqual([1, 7, 1059])
    expect(loadConfig({ ALLOWED_KINDS: 'x, -3, 0' }).allowedKinds).toEqual([1059])
    expect(loadConfig({ ALLOWED_KINDS: '' }).allowedKinds).toEqual([1059])
  })
})

describe('loadConfig trigger path', () => {
  const KEY = 'ab'.repeat(32)

  test('is off until the server has a key', () => {
    expect(loadConfig({}).trigger).toBeUndefined()
    expect(loadConfig({ SERVER_SECRET_KEY: '   ' }).trigger).toBeUndefined()
  })

  test('reads the key and the limits, with defaults', () => {
    const c = loadConfig({ SERVER_SECRET_KEY: KEY.toUpperCase() })
    expect(c.trigger).toEqual({
      secretKey: KEY,
      backfillSec: 300,
      maxAgeSec: 600,
      ttlSec: 3600,
      rateBurst: 200,
      rateRefillPerMin: 6000,
      extraEndpointHosts: [],
    })
    const custom = loadConfig({
      SERVER_SECRET_KEY: KEY,
      TRIGGER_BACKFILL_SEC: '60',
      TRIGGER_MAX_AGE_SEC: '90',
      TRIGGER_TTL_SEC: '120',
      TRIGGER_RATE_BURST: '7',
      TRIGGER_RATE_REFILL_PER_MIN: '8',
      PUSH_ENDPOINT_HOSTS: 'Push.Example.org, other.example',
    })
    expect(custom.trigger).toMatchObject({
      backfillSec: 60, maxAgeSec: 90, ttlSec: 120, rateBurst: 7, rateRefillPerMin: 8,
      extraEndpointHosts: ['push.example.org', 'other.example'],
    })
  })

  test('stops on a number that is not a number, instead of quietly turning a limit off', () => {
    for (const [name, value] of [
      ['TRIGGER_MAX_AGE_SEC', '10m'], ['TRIGGER_MAX_AGE_SEC', 'Infinity'], ['TRIGGER_MAX_AGE_SEC', '0'], ['TRIGGER_MAX_AGE_SEC', '-5'],
      ['TRIGGER_BACKFILL_SEC', 'NaN'], ['TRIGGER_TTL_SEC', 'abc'], ['TRIGGER_TTL_SEC', '-1'],
      ['TRIGGER_RATE_BURST', 'Infinity'], ['TRIGGER_RATE_BURST', '0'], ['TRIGGER_RATE_REFILL_PER_MIN', '-1'],
    ] as const) {
      expect(() => loadConfig({ SERVER_SECRET_KEY: KEY, [name]: value })).toThrow(name)
    }
  })

  test('an empty value means the default', () => {
    expect(loadConfig({ SERVER_SECRET_KEY: KEY, TRIGGER_MAX_AGE_SEC: '' }).trigger?.maxAgeSec).toBe(600)
  })

  test('a trigger may not outlive the ids that stop it being replayed', () => {
    expect(() => loadConfig({ SERVER_SECRET_KEY: KEY, POLL_LOOKBACK_SEC: '600', TRIGGER_MAX_AGE_SEC: '600' })).toThrow('POLL_LOOKBACK_SEC')
    expect(loadConfig({ SERVER_SECRET_KEY: KEY, POLL_LOOKBACK_SEC: '601', TRIGGER_MAX_AGE_SEC: '600' }).trigger?.maxAgeSec).toBe(600)
  })

  test('stops on a key that is not 64 hex, instead of starting without triggers', () => {
    for (const bad of ['abc', 'zz'.repeat(32), KEY + 'a']) {
      expect(() => loadConfig({ SERVER_SECRET_KEY: bad })).toThrow('SERVER_SECRET_KEY')
    }
  })
})
