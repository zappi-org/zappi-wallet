import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  bucketDuration,
  buildUsageBatchBody,
  validateUsageApp,
  USAGE_ERROR_CODES,
  USAGE_FLOW_STEPS,
  USAGE_SECURITY_ERROR_CODES,
  validateUsageEvent,
  type UsageAppInfo,
  type UsageEvent,
} from '@/core/constants/usage-stats-allowlist'
import { createUsageStatsService } from '@/core/services/usage-stats.service'
import { createUsageStatsTransport, detectUsagePlatform, mapUsageChannel } from '@/adapters/telemetry/usage-stats-transport'

const APP: UsageAppInfo = { version: '1.2.3', channel: 'production', platform: 'ios', standalone: true }

function setup(initial = true) {
  let enabled = initial
  let t = 0
  const sent: string[] = []
  const svc = createUsageStatsService({
    transport: { send: (b) => void sent.push(b) },
    isEnabled: () => enabled,
    app: () => APP,
    now: () => t,
  })
  return {
    svc,
    sent,
    setEnabled: (v: boolean) => { enabled = v },
    advance: (ms: number) => { t += ms },
    batches: () => sent.map((b) => JSON.parse(b) as { v: number; events: UsageEvent[]; app: UsageAppInfo }),
  }
}

describe('allowlists', () => {
  it('step lists match the agreed model', () => {
    expect(USAGE_FLOW_STEPS).toEqual({
      onboarding: ['welcome', 'mnemonic', 'pin', 'pin-confirm', 'recovering'],
      send: ['destination', 'amount', 'confirm', 'sending', 'complete', 'created'],
      receive: ['redeem', 'amount', 'request', 'received', 'redeem-confirm-trusted', 'redeem-confirm-untrusted'],
      swap_out: ['provider', 'amount', 'confirm', 'progress'],
      add_mint: ['validating', 'adding', 'restoring'],
    })
  })

  it('error codes exclude every security code and include the rest', () => {
    for (const c of USAGE_SECURITY_ERROR_CODES) expect(USAGE_ERROR_CODES).not.toContain(c)
    expect(USAGE_ERROR_CODES).toContain('MINT_CONNECTION')
    expect(USAGE_ERROR_CODES).toContain('SWAP_FAILED')
  })

  const base = { flow: 'send', step: 'amount', outcome: 'ok', duration: '<3s' }
  it.each([
    ['unknown flow', { ...base, flow: 'login' }],
    ['step of another flow', { ...base, step: 'welcome' }],
    ['unknown outcome', { ...base, outcome: 'success' }],
    ['unknown duration', { ...base, duration: '5s' }],
    ['raw ms duration', { ...base, duration: 1234 }],
    ['errorCode with ok', { ...base, errorCode: 'TIMEOUT' }],
    ['unknown errorCode', { ...base, outcome: 'fail', errorCode: 'boom' }],
    ['security errorCode', { ...base, outcome: 'fail', errorCode: 'UNLOCK_FAILED' }],
    ['extra key', { ...base, amount: 5 }],
    ['not an object', 'send'],
  ])('drops the whole event: %s', (_n, input) => {
    expect(validateUsageEvent(input)).toBeNull()
  })

  it('accepts a valid fail event', () => {
    expect(validateUsageEvent({ ...base, outcome: 'fail', errorCode: 'TIMEOUT' })).toEqual({
      flow: 'send', step: 'amount', outcome: 'fail', errorCode: 'TIMEOUT', duration: '<3s',
    })
  })
})

describe('duration buckets', () => {
  it.each([
    [0, '<3s'], [2999, '<3s'], [3000, '3-10s'], [9999, '3-10s'],
    [10000, '10-30s'], [29999, '10-30s'], [30000, '>30s'], [9e9, '>30s'],
  ])('%d ms -> %s', (ms, bucket) => expect(bucketDuration(ms)).toBe(bucket))
  it('rejects invalid input', () => {
    expect(bucketDuration(-1)).toBeNull()
    expect(bucketDuration(NaN)).toBeNull()
  })
})

describe('app build', () => {
  const body = (app: unknown) => buildUsageBatchBody([{ flow: 'send', step: 'amount', outcome: 'ok', duration: '<3s' }], app as UsageAppInfo)

  it('validates build: 7 lowercase hex or absent', () => {
    expect(validateUsageApp({ ...APP })).toEqual(APP)
    expect(validateUsageApp({ ...APP, build: 'a1b2c3d' })).toEqual({ ...APP, build: 'a1b2c3d' })
    for (const bad of ['unknown', 'A1B2C3D', 'a1b2c3', 'a1b2c3d4', '', 7, null, undefined]) {
      expect(validateUsageApp({ ...APP, build: bad })).toBeNull()
    }
  })

  it('the batch carries build last in app, and omits it when unknown', () => {
    expect(JSON.parse(body({ ...APP, build: 'a1b2c3d' })!).app).toEqual({ ...APP, build: 'a1b2c3d' })
    expect(Object.keys(JSON.parse(body({ ...APP, build: 'a1b2c3d' })!).app)).toEqual(['version', 'channel', 'platform', 'standalone', 'build'])
    expect(JSON.parse(body(APP)!).app.build).toBeUndefined()
    expect(body({ ...APP, build: 'unknown' })).toBeNull()
  })

  it('readUsageAppInfo includes a valid build and omits the unknown marker', async () => {
    const { readUsageAppInfo } = await import('@/adapters/telemetry/usage-stats-transport')
    expect(readUsageAppInfo('1.2.3', 'nightly', false, 'a1b2c3d').build).toBe('a1b2c3d')
    expect('build' in readUsageAppInfo('1.2.3', 'nightly', false, 'unknown')).toBe(false)
    expect('build' in readUsageAppInfo('1.2.3', 'nightly', false)).toBe(false)
  })
})

describe('collector', () => {
  it('emits one summary per attempt with the last step, bucketed duration, and key-exact payload', () => {
    const h = setup()
    h.svc.startFlow('send')
    h.svc.setStep('send', 'destination')
    h.svc.setStep('send', 'confirm')
    h.advance(12_000)
    h.svc.finishFlow('send', 'fail', 'MINT_CONNECTION')
    h.svc.startFlow('receive')
    h.svc.setStep('receive', 'redeem')
    h.svc.finishFlow('receive', 'ok')
    h.svc.flush('pagehide')
    const [batch] = h.batches()
    expect(batch.v).toBe(1)
    expect(Object.keys(batch).sort()).toEqual(['app', 'events', 'v'])
    expect(Object.keys(batch.app).sort()).toEqual(['channel', 'platform', 'standalone', 'version'])
    expect(batch.events).toEqual([
      { flow: 'send', step: 'confirm', outcome: 'fail', errorCode: 'MINT_CONNECTION', duration: '10-30s' },
      { flow: 'receive', step: 'redeem', outcome: 'ok', duration: '<3s' },
    ])
    for (const e of batch.events) {
      expect(Object.keys(e).every((k) => ['flow', 'step', 'outcome', 'errorCode', 'duration'].includes(k))).toBe(true)
    }
    expect(h.sent[0]).not.toMatch(/day|session|device|user/i)
  })

  it('produces no event for security error codes', () => {
    const h = setup()
    for (const code of USAGE_SECURITY_ERROR_CODES) {
      h.svc.startFlow('onboarding')
      h.svc.setStep('onboarding', 'pin')
      h.svc.finishFlow('onboarding', 'fail', code as never)
    }
    h.svc.flush('pagehide')
    expect(h.sent).toHaveLength(0)
  })

  it('drops an attempt that saw an invalid step, and never coerces', () => {
    const h = setup()
    h.svc.startFlow('send')
    h.svc.setStep('send', 'welcome' as never)
    h.svc.finishFlow('send', 'ok')
    h.svc.flush('pagehide')
    expect(h.sent).toHaveLength(0)
  })

  it('ignores finish without an open flow or a reached step', () => {
    const h = setup()
    h.svc.finishFlow('send', 'ok')
    h.svc.startFlow('send')
    h.svc.finishFlow('send', 'ok')
    h.svc.flush('pagehide')
    expect(h.sent).toHaveLength(0)
  })

  it('pagehide abandons open flows that reached a step, skips ones that did not', () => {
    const h = setup()
    h.svc.startFlow('send')
    h.svc.setStep('send', 'amount')
    h.svc.startFlow('add_mint')
    h.advance(31_000)
    h.svc.flush('pagehide')
    expect(h.batches()[0].events).toEqual([
      { flow: 'send', step: 'amount', outcome: 'abandon', duration: '>30s' },
    ])
    h.svc.flush('pagehide')
    expect(h.sent).toHaveLength(1)
  })

  it('hidden sends nothing for open flows; returning and finishing yields ok, no abandon', () => {
    const h = setup()
    h.svc.startFlow('send')
    h.svc.setStep('send', 'confirm')
    h.svc.flush('hidden')
    expect(h.sent).toHaveLength(0)
    h.advance(4_000)
    h.svc.finishFlow('send', 'ok')
    h.svc.flush('hidden')
    expect(h.batches()).toHaveLength(1)
    expect(h.batches()[0].events).toEqual([
      { flow: 'send', step: 'confirm', outcome: 'ok', duration: '3-10s' },
    ])
  })

  it('hidden sends only finished events and keeps the open flow', () => {
    const h = setup()
    h.svc.startFlow('receive'); h.svc.setStep('receive', 'redeem'); h.svc.finishFlow('receive', 'ok')
    h.svc.startFlow('send'); h.svc.setStep('send', 'amount')
    h.svc.flush('hidden')
    expect(h.batches()[0].events.map((e) => e.flow)).toEqual(['receive'])
    h.svc.flush('pagehide')
    expect(h.batches()[1].events).toEqual([{ flow: 'send', step: 'amount', outcome: 'abandon', duration: '<3s' }])
  })

  it('restarting an open flow abandons the old attempt', () => {
    const h = setup()
    h.svc.startFlow('swap_out')
    h.svc.setStep('swap_out', 'provider')
    h.svc.startFlow('swap_out')
    h.svc.setStep('swap_out', 'amount')
    h.svc.finishFlow('swap_out', 'ok')
    h.svc.flush('pagehide')
    expect(h.batches()[0].events.map((e) => [e.step, e.outcome])).toEqual([
      ['provider', 'abandon'], ['amount', 'ok'],
    ])
  })

  it('keeps at most 20 events, dropping the oldest', () => {
    const h = setup()
    for (let i = 0; i < 25; i++) {
      h.svc.startFlow('send')
      h.svc.setStep('send', i < 5 ? 'amount' : 'confirm')
      h.svc.finishFlow('send', 'ok')
    }
    h.svc.flush('pagehide')
    const events = h.batches()[0].events
    expect(events).toHaveLength(20)
    expect(events.every((e) => e.step === 'confirm')).toBe(true)
  })

  it('is inert when disabled and drops the queue when toggled off', () => {
    const h = setup(false)
    h.svc.startFlow('send')
    h.svc.setStep('send', 'amount')
    h.svc.finishFlow('send', 'ok')
    h.setEnabled(true)
    h.svc.flush('pagehide')
    expect(h.sent).toHaveLength(0)

    h.svc.startFlow('send')
    h.svc.setStep('send', 'amount')
    h.svc.finishFlow('send', 'ok')
    h.svc.startFlow('receive')
    h.svc.setStep('receive', 'redeem')
    h.setEnabled(false)
    h.svc.sync()
    h.setEnabled(true)
    h.svc.flush('pagehide')
    expect(h.sent).toHaveLength(0)
  })
})

describe('batch body', () => {
  const ev: UsageEvent = { flow: 'swap_out', step: 'confirm', outcome: 'fail', errorCode: 'SWAP_OUT_PROVIDER_UNREACHABLE', duration: '10-30s' }
  it('caps at 20 events and 4KB', () => {
    const body = buildUsageBatchBody(Array.from({ length: 50 }, () => ev), APP)!
    expect(JSON.parse(body).events).toHaveLength(20)
    expect(body.length).toBeLessThanOrEqual(4096)
    const huge = { ...APP, version: 'x'.repeat(32) }
    expect(buildUsageBatchBody([ev], huge)!.length).toBeLessThanOrEqual(4096)
  })
  it('drops invalid events and rejects a bad app block', () => {
    const body = buildUsageBatchBody([ev, { ...ev, step: 'nope' } as never], APP)!
    expect(JSON.parse(body).events).toHaveLength(1)
    expect(buildUsageBatchBody([ev], { ...APP, channel: 'x' } as never)).toBeNull()
    expect(buildUsageBatchBody([], APP)).toBeNull()
  })
})

describe('transport and app info', () => {
  const origBeacon = Object.getOwnPropertyDescriptor(navigator, 'sendBeacon')
  afterEach(() => {
    vi.unstubAllGlobals()
    if (origBeacon) Object.defineProperty(navigator, 'sendBeacon', origBeacon)
    else delete (navigator as unknown as Record<string, unknown>).sendBeacon
  })

  it('uses sendBeacon with a text/plain blob', () => {
    const beacon = vi.fn(() => true)
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true })
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    createUsageStatsTransport('/api/stats').send('{"v":1}')
    expect(beacon).toHaveBeenCalledTimes(1)
    const [url, blob] = beacon.mock.calls[0] as unknown as [string, Blob]
    expect(url).toBe('/api/stats')
    expect(blob.type).toBe('text/plain')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('falls back to keepalive fetch and swallows failures', async () => {
    Object.defineProperty(navigator, 'sendBeacon', { value: () => false, configurable: true })
    const fetchSpy = vi.fn(() => Promise.reject(new Error('offline')))
    vi.stubGlobal('fetch', fetchSpy)
    createUsageStatsTransport('/api/stats').send('{"v":1}')
    expect(fetchSpy).toHaveBeenCalledWith('/api/stats', expect.objectContaining({
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'text/plain' }, body: '{"v":1}',
    }))
    await Promise.resolve()
  })

  it('maps channel and platform', () => {
    expect(mapUsageChannel('main', false)).toBe('production')
    expect(mapUsageChannel('staging', false)).toBe('staging')
    expect(mapUsageChannel('nightly', false)).toBe('nightly')
    expect(mapUsageChannel('main', true)).toBe('dev')
    expect(detectUsagePlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)')).toBe('ios')
    expect(detectUsagePlatform('Mozilla/5.0 (Linux; Android 14)')).toBe('android')
    expect(detectUsagePlatform('Mozilla/5.0 (X11; Linux x86_64)')).toBe('desktop')
    expect(detectUsagePlatform('curl')).toBe('other')
  })
})

describe('composition wiring', () => {
  beforeEach(() => vi.resetModules())

  it('is inert with an empty endpoint: no listeners, no network, no storage', async () => {
    const beacon = vi.fn(() => true)
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true })
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const add = vi.spyOn(document, 'addEventListener')
    const { createUsageStats } = await import('@/composition/usage-stats')
    const api = createUsageStats('')
    api.startFlow('send'); api.setStep('send', 'amount'); api.finishFlow('send', 'ok'); api.flush('pagehide')
    expect(add).not.toHaveBeenCalledWith('visibilitychange', expect.anything())
    expect(beacon).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    add.mockRestore()
    vi.unstubAllGlobals()
  })

  it('flushes on hidden and pagehide only while the setting is true, with no storage writes', async () => {
    const beacon = vi.fn(() => true)
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true })
    const lsSet = vi.spyOn(Storage.prototype, 'setItem')
    const idbOpen = vi.fn()
    vi.stubGlobal('indexedDB', { open: idbOpen })
    const { useAppStore } = await import('@/store')
    const { createUsageStats } = await import('@/composition/usage-stats')
    const api = createUsageStats('/api/stats')
    const setting = (v: boolean | undefined) =>
      useAppStore.setState((s) => ({ settings: { ...s.settings, usageStats: v } }))

    // Not opted in: nothing.
    setting(undefined)
    api.startFlow('send'); api.setStep('send', 'amount')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(beacon).not.toHaveBeenCalled()

    setting(true)
    const vis = vi.spyOn(document, 'visibilityState', 'get')
    vis.mockReturnValue('visible')
    api.startFlow('send'); api.setStep('send', 'amount'); api.finishFlow('send', 'ok')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(beacon).not.toHaveBeenCalled()
    vis.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(beacon).toHaveBeenCalledTimes(1)

    api.startFlow('receive'); api.setStep('receive', 'redeem')
    window.dispatchEvent(new Event('pagehide'))
    expect(beacon).toHaveBeenCalledTimes(2)

    // Toggled off at runtime: queued data is dropped.
    api.startFlow('send'); api.setStep('send', 'amount'); api.finishFlow('send', 'ok')
    setting(false)
    setting(true)
    window.dispatchEvent(new Event('pagehide'))
    expect(beacon).toHaveBeenCalledTimes(2)

    expect(lsSet).not.toHaveBeenCalledWith(expect.stringMatching(/stat|usage/i), expect.anything())
    expect(idbOpen).not.toHaveBeenCalled()
    vis.mockRestore(); lsSet.mockRestore()
    vi.unstubAllGlobals()
  })
})
