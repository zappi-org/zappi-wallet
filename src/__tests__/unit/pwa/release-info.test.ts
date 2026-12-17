import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildReleaseInfo,
  compareVersions,
  fetchReleaseInfo,
  isRiskyUpdate,
  type ReleaseInfo,
} from '@/pwa/release-info'

const info = (over: Partial<ReleaseInfo> = {}): ReleaseInfo => ({
  version: '0.6.0',
  risky: true,
  id: '0.6.0',
  ...over,
})

describe('compareVersions', () => {
  it.each([
    ['0.4.4', '0.5.0', -1],
    ['0.5.0', '0.4.4', 1],
    ['0.4.4', '0.4.4', 0],
    ['0.4.4-cf.1', '0.5.0', -1],
    ['0.4.4-cf.1', '0.4.4', -1],
    ['0.4.4', '0.4.4-cf.1', 1],
    ['0.4.4-cf.2', '0.4.4-cf.10', -1],
    ['0.4.4-alpha', '0.4.4-1', 1],
    ['0.4.4-cf', '0.4.4-cf.1', -1],
    ['0.10.0', '0.9.0', 1],
    ['v1.0.0+build5', '1.0.0', 0],
  ])('%s vs %s', (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected)
  })

  it('returns null for unparseable input', () => {
    expect(compareVersions('abc', '0.1.0')).toBeNull()
    expect(compareVersions('0.1.0', '')).toBeNull()
  })
})

describe('isRiskyUpdate', () => {
  it('risky only when flagged and strictly newer', () => {
    expect(isRiskyUpdate('0.5.0', info())).toBe(true)
    expect(isRiskyUpdate('0.4.4-cf.1', info({ version: '0.5.0' }))).toBe(true)
  })

  it('same or older version is never risky', () => {
    expect(isRiskyUpdate('0.6.0', info())).toBe(false)
    expect(isRiskyUpdate('0.7.0', info())).toBe(false)
  })

  it('unflagged, missing or unparseable info is not risky', () => {
    expect(isRiskyUpdate('0.5.0', info({ risky: false }))).toBe(false)
    expect(isRiskyUpdate('0.5.0', null)).toBe(false)
    expect(isRiskyUpdate('0.5.0', info({ version: 'garbage' }))).toBe(false)
    expect(isRiskyUpdate('garbage', info())).toBe(false)
  })
})

describe('buildReleaseInfo', () => {
  it('flags only the listed version', () => {
    const flags = { '0.6.0': { risky: true } }
    expect(buildReleaseInfo('0.6.0', flags)).toEqual({ version: '0.6.0', risky: true, id: '0.6.0' })
    expect(buildReleaseInfo('0.5.0', flags)).toEqual({ version: '0.5.0', risky: false, id: '0.5.0' })
  })

  it('tolerates empty or malformed flags', () => {
    expect(buildReleaseInfo('0.5.0', {}).risky).toBe(false)
    expect(buildReleaseInfo('0.5.0', null).risky).toBe(false)
    expect(buildReleaseInfo('0.5.0', { '0.5.0': { risky: 'yes' } }).risky).toBe(false)
  })
})

describe('fetchReleaseInfo (fail-open)', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('returns the parsed info and bypasses the HTTP cache', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => info() })
    await expect(fetchReleaseInfo()).resolves.toEqual(info())
    expect(fetchMock).toHaveBeenCalledWith('/release-info.json', expect.objectContaining({ cache: 'no-store' }))
  })

  it('returns null on non-200', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404, json: async () => ({}) })
    await expect(fetchReleaseInfo()).resolves.toBeNull()
    expect(console.warn).toHaveBeenCalled()
  })

  it('returns null on bad JSON', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => { throw new SyntaxError('bad') } })
    await expect(fetchReleaseInfo()).resolves.toBeNull()
  })

  it('returns null on wrong shape', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ version: '1.0.0', risky: 'true' }) })
    await expect(fetchReleaseInfo()).resolves.toBeNull()
  })

  it('returns null on network error', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'))
    await expect(fetchReleaseInfo()).resolves.toBeNull()
  })

  it('aborts and returns null on timeout', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }))
    const pending = fetchReleaseInfo(1000)
    await vi.advanceTimersByTimeAsync(1000)
    await expect(pending).resolves.toBeNull()
  })
})
