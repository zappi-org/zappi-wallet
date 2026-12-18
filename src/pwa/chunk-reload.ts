/**
 * Recover from a failed dynamic import (stale or poisoned chunk after a deploy).
 * Reloads at most once per RELOAD_WINDOW_MS (sessionStorage guard) so a chunk
 * that stays broken ends on the error screen instead of a reload loop.
 */
const FLAG_KEY = 'zappi:chunk-reload-at'
const RELOAD_WINDOW_MS = 60_000

const CHUNK_ERROR_PATTERNS = [
  /Failed to fetch dynamically imported module/i, // Chromium
  /error loading dynamically imported module/i, // Firefox
  /Importing a module script failed/i, // Safari
  /Unable to preload CSS for/i, // vite CSS preload helper
]

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return CHUNK_ERROR_PATTERNS.some((p) => p.test(message))
}

/** Returns true if a reload was triggered, false if one already happened recently. */
export function reloadOnceForChunkError(now: number = Date.now()): boolean {
  try {
    const last = Number(sessionStorage.getItem(FLAG_KEY))
    if (last && now - last < RELOAD_WINDOW_MS) return false
    sessionStorage.setItem(FLAG_KEY, String(now))
  } catch {
    return false // no sessionStorage: cannot guard against loops, so do not reload
  }
  window.location.reload()
  return true
}

/** Call once at startup. vite dispatches `vite:preloadError` when a preload/import fails. */
export function installChunkReloadHandler(target: Window = window): void {
  target.addEventListener('vite:preloadError', (event) => {
    if (reloadOnceForChunkError()) event.preventDefault()
  })
}
