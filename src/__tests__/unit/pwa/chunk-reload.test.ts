import { readFileSync, existsSync } from 'node:fs'
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { isChunkLoadError, reloadOnceForChunkError, installChunkReloadHandler } from '@/pwa/chunk-reload'

describe('isChunkLoadError', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://x/assets/a.js',
    'error loading dynamically imported module',
    'Importing a module script failed.',
    'Unable to preload CSS for /assets/a.css',
  ])('matches %s', (m) => expect(isChunkLoadError(new Error(m))).toBe(true))

  it('ignores other errors', () => {
    expect(isChunkLoadError(new Error('boom'))).toBe(false)
    expect(isChunkLoadError(undefined)).toBe(false)
  })
})

describe('reloadOnceForChunkError', () => {
  const reload = vi.fn()
  beforeEach(() => {
    sessionStorage.clear()
    reload.mockClear()
    vi.stubGlobal('location', { reload })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('reloads once, then refuses within the window', () => {
    expect(reloadOnceForChunkError(1000)).toBe(true)
    expect(reloadOnceForChunkError(2000)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('allows another reload after the window', () => {
    reloadOnceForChunkError(1000)
    expect(reloadOnceForChunkError(1000 + 61_000)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('does not reload when sessionStorage is unavailable', () => {
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('denied') }, setItem: () => {} })
    expect(reloadOnceForChunkError()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('vite:preloadError triggers the reload and prevents default', () => {
    const target = new EventTarget() as unknown as Window
    installChunkReloadHandler(target)
    const ev = new Event('vite:preloadError', { cancelable: true })
    target.dispatchEvent(ev)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(ev.defaultPrevented).toBe(true)
  })
})

describe('Cloudflare Pages asset 404 contract', () => {
  it('ships assets/404.html and keeps the SPA fallback', () => {
    expect(existsSync('public/assets/404.html')).toBe(true)
    expect(readFileSync('public/_redirects', 'utf8')).toMatch(/^\/\*\s+\/index\.html\s+200$/m)
  })

  it('does not precache assets/404.html in the service worker', () => {
    expect(readFileSync('vite.config.ts', 'utf8')).toContain("globIgnores: ['assets/404.html']")
  })
})
