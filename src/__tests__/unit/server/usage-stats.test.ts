import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  USAGE_DURATIONS,
  USAGE_ERROR_CODES,
  USAGE_FLOW_STEPS,
  USAGE_OUTCOMES,
  USAGE_SECURITY_ERROR_CODES as SECURITY_ERROR_CODES,
  validateUsageEvent,
} from '@/core/constants/usage-stats-allowlist'
import { handleStats, type StatsEnv } from '../../../../server/usage-stats/handler'
import { MAX_BODY_BYTES, parseStatsBody } from '../../../../server/usage-stats/validate'
import { onRequest } from '../../../../functions/api/stats'

const APP = { version: '1.2.3', channel: 'nightly', platform: 'ios', standalone: true }
const EVENT = { flow: 'send', step: 'confirm', outcome: 'ok', duration: '<3s' }
const NOW = new Date('2026-12-17T23:59:59Z')

const body = (o: unknown) => JSON.stringify(o)
const batch = (events: unknown[], ...rest: [unknown?]) => ({
  v: 1,
  events,
  app: rest.length ? rest[0] : APP,
})

function makeEnv() {
  const write = vi.fn()
  return { env: { USAGE_STATS: { writeDataPoint: write } } as StatsEnv, write }
}

function post(text: string, init: RequestInit = {}) {
  return new Request('https://x.test/api/stats', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: text,
    ...init,
  })
}

// Drift guard: the server must accept/reject exactly what the client's
// validateUsageEvent does, even if someone re-duplicates a list on either side.
describe('server vs client event validation parity', () => {
  const serverAccepts = (e: unknown) => {
    const r = parseStatsBody(body(batch([e])))
    return r.ok && r.events.length === 1
  }
  const flows = [...Object.keys(USAGE_FLOW_STEPS), 'unlock', 'constructor', '__proto__', '']
  const allSteps = [
    ...new Set([...Object.values(USAGE_FLOW_STEPS).flat(), 'usage-stats', 'x', 'constructor', '']),
  ]
  const codes = [...USAGE_ERROR_CODES, ...SECURITY_ERROR_CODES, 'NOPE', '']
  const outcomes = [...USAGE_OUTCOMES, 'success', '']
  const durations = [...USAGE_DURATIONS, '5s', '']

  it('agrees on the full flow x step cross-product', () => {
    let accepted = 0
    for (const flow of flows)
      for (const step of allSteps) {
        const e = { flow, step, outcome: 'ok', duration: '<3s' }
        expect(serverAccepts(e), `${flow}/${step}`).toBe(validateUsageEvent(e) !== null)
        if (validateUsageEvent(e)) accepted++
      }
    expect(accepted).toBe(Object.values(USAGE_FLOW_STEPS).flat().length)
  })

  it('agrees on every errorCode (fail, ok and abandon), security codes included', () => {
    for (const outcome of USAGE_OUTCOMES)
      for (const errorCode of codes) {
        const e = { flow: 'send', step: 'confirm', outcome, errorCode, duration: '3-10s' }
        expect(serverAccepts(e), `${outcome}/${errorCode}`).toBe(validateUsageEvent(e) !== null)
      }
    for (const c of USAGE_ERROR_CODES)
      expect(serverAccepts({ flow: 'send', step: 'confirm', outcome: 'fail', errorCode: c, duration: '<3s' })).toBe(true)
    for (const c of SECURITY_ERROR_CODES)
      expect(serverAccepts({ flow: 'send', step: 'confirm', outcome: 'fail', errorCode: c, duration: '<3s' })).toBe(false)
  })

  it('agrees on every outcome x duration, and on shape (extra keys, non-objects)', () => {
    for (const outcome of outcomes)
      for (const duration of durations) {
        const e = { flow: 'receive', step: 'redeem', outcome, duration }
        expect(serverAccepts(e), `${outcome}/${duration}`).toBe(validateUsageEvent(e) !== null)
      }
    const odd = [
      { ...EVENT, extra: 1 }, { ...EVENT, amount: 5 }, null, 'send', [EVENT], 5,
      { ...EVENT, errorCode: null }, { ...EVENT, errorCode: undefined },
    ]
    for (const e of odd) expect(serverAccepts(e)).toBe(validateUsageEvent(e) !== null)
  })
})

describe('parseStatsBody', () => {
  const ok = (events: unknown[], ...rest: [unknown?]) =>
    parseStatsBody(body(batch(events, rest.length ? rest[0] : APP)))

  it('accepts a valid batch', () => {
    const r = ok([EVENT])
    expect(r).toEqual({ ok: true, events: [{ ...EVENT, errorCode: '' }], app: { ...APP, build: '' } })
  })

  it('accepts an optional 7-hex build and rejects anything else', () => {
    expect(ok([EVENT], { ...APP, build: 'a1b2c3d' })).toEqual({ ok: true, events: [{ ...EVENT, errorCode: '' }], app: { ...APP, build: 'a1b2c3d' } })
    for (const bad of ['unknown', 'A1B2C3D', 'a1b2c3', 'a1b2c3d4', 'g1b2c3d', '', 7, null]) {
      expect(ok([EVENT], { ...APP, build: bad }).ok).toBe(false)
    }
  })

  it('accepts an empty batch', () => {
    expect(ok([])).toMatchObject({ ok: true, events: [] })
  })

  it('rejects malformed JSON, non-objects and wrong version', () => {
    expect(parseStatsBody('nope').ok).toBe(false)
    expect(parseStatsBody('[]').ok).toBe(false)
    expect(parseStatsBody('null').ok).toBe(false)
    expect(parseStatsBody(body({ ...batch([EVENT]), v: 2 })).ok).toBe(false)
    expect(parseStatsBody(body({ events: [EVENT], app: APP })).ok).toBe(false)
  })

  it('rejects non-array events and more than 20 events', () => {
    expect(parseStatsBody(body({ v: 1, events: {}, app: APP })).ok).toBe(false)
    expect(ok(Array(20).fill(EVENT)).ok).toBe(true)
    expect(ok(Array(21).fill(EVENT)).ok).toBe(false)
  })

  it.each<[string, unknown]>([
    ['missing app', undefined],
    ['null app', null],
    ['bad version', { ...APP, version: '1.2' }],
    ['version with v prefix', { ...APP, version: 'v1.2.3' }],
    ['version with build metadata', { ...APP, version: '1.2.3+abc' }],
    ['version too long', { ...APP, version: `1.2.3-${'a'.repeat(30)}` }],
    ['bad channel', { ...APP, channel: 'main' }],
    ['bad platform', { ...APP, platform: 'windows' }],
    ['standalone string', { ...APP, standalone: 'true' }],
    ['standalone missing', { version: APP.version, channel: APP.channel, platform: APP.platform }],
  ])('rejects the whole batch for invalid app: %s', (_n, app) => {
    expect(ok([EVENT], app).ok).toBe(false)
  })

  it('accepts prerelease versions up to 32 chars', () => {
    expect(ok([], { ...APP, version: '1.2.3-nightly.4' }).ok).toBe(true)
    const v = `1.2.3-${'a'.repeat(26)}`
    expect(v).toHaveLength(32)
    expect(ok([], { ...APP, version: v }).ok).toBe(true)
  })

  it.each<[string, unknown]>([
    ['unknown flow', { ...EVENT, flow: 'unlock' }],
    ['prototype flow key', { ...EVENT, flow: 'constructor' }],
    ['step from another flow', { ...EVENT, step: 'pin' }],
    ['unknown step', { ...EVENT, step: 'x' }],
    ['created on receive', { ...EVENT, flow: 'receive', step: 'created' }],
    ['redeem-confirm-trusted on send', { ...EVENT, step: 'redeem-confirm-trusted' }],
    ['redeem-confirm-untrusted on swap_out', { ...EVENT, flow: 'swap_out', step: 'redeem-confirm-untrusted' }],
    ['onboarding usage-stats', { ...EVENT, flow: 'onboarding', step: 'usage-stats' }],
    ['bad outcome', { ...EVENT, outcome: 'success' }],
    ['bad duration', { ...EVENT, duration: '5s' }],
    ['missing duration', { flow: 'send', step: 'confirm', outcome: 'ok' }],
    ['errorCode on ok', { ...EVENT, errorCode: 'TIMEOUT' }],
    ['errorCode on abandon', { ...EVENT, outcome: 'abandon', errorCode: 'TIMEOUT' }],
    ['unknown errorCode', { ...EVENT, outcome: 'fail', errorCode: 'NOPE' }],
    ['non-string errorCode', { ...EVENT, outcome: 'fail', errorCode: 5 }],
    ['null errorCode', { ...EVENT, outcome: 'fail', errorCode: null }],
    ['not an object', 'send'],
    ['array', [EVENT]],
    ['null', null],
    ...SECURITY_ERROR_CODES.map((c): [string, unknown] => [
      `security code ${c}`,
      { ...EVENT, outcome: 'fail', errorCode: c },
    ]),
  ])('drops an event with %s but keeps the others', (_n, bad) => {
    const r = ok([EVENT, bad, EVENT])
    expect(r).toMatchObject({ ok: true })
    if (r.ok) expect(r.events).toHaveLength(2)
  })

  it('accepts a failure with an allowed errorCode', () => {
    const r = ok([{ ...EVENT, outcome: 'fail', errorCode: 'TOKEN_SPENT' }])
    expect(r).toMatchObject({ ok: true, events: [{ errorCode: 'TOKEN_SPENT', outcome: 'fail' }] })
  })

  it('accepts every flow/step pair and every duration/outcome', () => {
    for (const [flow, steps] of Object.entries(USAGE_FLOW_STEPS))
      for (const step of steps)
        for (const duration of ['<3s', '3-10s', '10-30s', '>30s'])
          for (const outcome of ['ok', 'fail', 'abandon']) {
            const r = ok([{ flow, step, outcome, duration }])
            expect(r).toMatchObject({ ok: true })
            if (r.ok) expect(r.events).toHaveLength(1)
          }
  })
})

describe('handleStats', () => {
  afterEach(() => vi.restoreAllMocks())

  it('returns 204 and writes one row per valid event with exact mapping', async () => {
    const { env, write } = makeEnv()
    const res = await handleStats(
      post(body(batch([
        { ...EVENT, outcome: 'fail', errorCode: 'TIMEOUT', duration: '>30s' },
        { ...EVENT, flow: 'onboarding', step: 'pin-confirm', outcome: 'abandon' },
        { flow: 'bogus', step: 'x', outcome: 'ok', duration: '<3s' },
      ], { ...APP, standalone: false }))),
      env,
      NOW,
    )
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(write).toHaveBeenCalledTimes(2)
    expect(write).toHaveBeenNthCalledWith(1, {
      indexes: ['send'],
      blobs: ['send', 'confirm', 'fail', 'TIMEOUT', '>30s', '1.2.3', 'nightly', 'ios', '0', '2026-12-17', ''],
      doubles: [1],
    })
    expect(write).toHaveBeenNthCalledWith(2, {
      indexes: ['onboarding'],
      blobs: ['onboarding', 'pin-confirm', 'abandon', '', '<3s', '1.2.3', 'nightly', 'ios', '0', '2026-12-17', ''],
      doubles: [1],
    })
  })

  it('maps the build to blob11 (blob1..10 unchanged)', async () => {
    const { env, write } = makeEnv()
    const res = await handleStats(post(body(batch([EVENT], { ...APP, build: 'a1b2c3d' }))), env, NOW)
    expect(res.status).toBe(204)
    expect(write.mock.calls[0][0].blobs).toEqual(['send', 'confirm', 'ok', '', '<3s', '1.2.3', 'nightly', 'ios', '1', '2026-12-17', 'a1b2c3d'])
    expect((await handleStats(post(body(batch([EVENT], { ...APP, build: 'nope' }))), env, NOW)).status).toBe(400)
  })

  it('maps standalone true to "1" and uses the UTC day of receipt', async () => {
    const { env, write } = makeEnv()
    await handleStats(post(body(batch([EVENT]))), env, new Date('2026-01-02T00:00:00Z'))
    expect(write.mock.calls[0][0].blobs[8]).toBe('1')
    expect(write.mock.calls[0][0].blobs[9]).toBe('2026-01-02')
  })

  it('returns 204 and writes nothing for an empty batch or all-dropped events', async () => {
    const { env, write } = makeEnv()
    expect((await handleStats(post(body(batch([]))), env, NOW)).status).toBe(204)
    const sec = { ...EVENT, outcome: 'fail', errorCode: 'UNLOCK_FAILED' }
    expect((await handleStats(post(body(batch([sec]))), env, NOW)).status).toBe(204)
    expect(write).not.toHaveBeenCalled()
  })

  it('returns 400 for validation failures and writes nothing', async () => {
    const { env, write } = makeEnv()
    expect((await handleStats(post('garbage'), env, NOW)).status).toBe(400)
    expect((await handleStats(post(body(batch([EVENT], { ...APP, channel: 'x' }))), env, NOW)).status).toBe(400)
    expect(write).not.toHaveBeenCalled()
  })

  it.each(['GET', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'])('returns 405 for %s', async (method) => {
    const { env, write } = makeEnv()
    const res = await handleStats(new Request('https://x.test/api/stats', { method }), env, NOW)
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('POST')
    expect(write).not.toHaveBeenCalled()
  })

  it('accepts a body of exactly 4096 bytes and rejects 4097 with 413', async () => {
    const { env } = makeEnv()
    const base = body(batch([EVENT]))
    const pad = (n: number) => base.slice(0, -1) + ' '.repeat(n - base.length) + '}'
    expect(new TextEncoder().encode(pad(MAX_BODY_BYTES)).byteLength).toBe(4096)
    expect((await handleStats(post(pad(MAX_BODY_BYTES)), env, NOW)).status).toBe(204)
    expect((await handleStats(post(pad(MAX_BODY_BYTES + 1)), env, NOW)).status).toBe(413)
  })

  it('returns 413 on a declared content-length over the limit', async () => {
    const { env } = makeEnv()
    const req = post(body(batch([EVENT])), { headers: { 'content-length': '5000' } })
    expect((await handleStats(req, env, NOW)).status).toBe(413)
  })

  it('counts bytes, not characters', async () => {
    const { env } = makeEnv()
    const text = body(batch([EVENT])).slice(0, -1) + ' '.repeat(10) + '"é":"' + 'é'.repeat(2000) + '"}'
    expect(text.length).toBeLessThan(4096)
    expect((await handleStats(post(text), env, NOW)).status).toBe(413)
  })

  it('still validates and returns 204 without the binding, and 400 when invalid', async () => {
    expect((await handleStats(post(body(batch([EVENT]))), {}, NOW)).status).toBe(204)
    expect((await handleStats(post('x'), {}, NOW)).status).toBe(400)
  })

  it('swallows a failing writeDataPoint', async () => {
    const env = { USAGE_STATS: { writeDataPoint: () => { throw new Error('boom') } } }
    expect((await handleStats(post(body(batch([EVENT]))), env, NOW)).status).toBe(204)
  })

  it('never logs the body, IP or headers', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    )
    const { env } = makeEnv()
    const headers = { 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '203.0.113.9' }
    await handleStats(post(body(batch([EVENT])), { headers }), env, NOW)
    await handleStats(post('secret-garbage', { headers }), env, NOW)
    await handleStats(post(' '.repeat(5000), { headers }), env, NOW)
    await handleStats(new Request('https://x.test/api/stats', { method: 'GET', headers }), env, NOW)
    for (const s of spies) expect(s).not.toHaveBeenCalled()
  })

  it('does not echo input in any response', async () => {
    const { env } = makeEnv()
    const res = await handleStats(post('secret-garbage'), env, NOW)
    expect(await res.text()).toBe('')
    expect([...res.headers.keys()]).not.toContain('set-cookie')
  })
})

describe('Pages Function entry', () => {
  it('delegates to the handler with the Pages env', async () => {
    const { env, write } = makeEnv()
    const res = await onRequest({ request: post(body(batch([EVENT]))), env })
    expect(res.status).toBe(204)
    expect(write).toHaveBeenCalledTimes(1)
  })
})
