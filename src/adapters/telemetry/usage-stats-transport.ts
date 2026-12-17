import type { UsageStatsTransport } from '@/core/ports/driven/usage-stats-transport.port'
import { USAGE_BUILD_RE, type UsageAppInfo, type UsageChannel, type UsagePlatform } from '@/core/constants/usage-stats-allowlist'

/**
 * Same-origin POST, `text/plain` (a simple request: no CORS preflight).
 * Failures are discarded; nothing is retried or stored.
 */
export function createUsageStatsTransport(endpoint: string): UsageStatsTransport {
  return {
    send(body) {
      try {
        const blob = new Blob([body], { type: 'text/plain' })
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          if (navigator.sendBeacon(endpoint, blob)) return
        }
        if (typeof fetch === 'function') {
          void fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body,
            keepalive: true,
            credentials: 'omit',
            cache: 'no-store',
          }).catch(() => {})
        }
      } catch {
        // discard
      }
    },
  }
}

export function detectUsagePlatform(userAgent: string, maxTouchPoints = 0): UsagePlatform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios'
  // iPadOS 13+ reports as a Mac with touch.
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'ios'
  if (/Android/i.test(userAgent)) return 'android'
  if (/Windows|Macintosh|Linux|X11|CrOS/i.test(userAgent)) return 'desktop'
  return 'other'
}

export function mapUsageChannel(channel: string, isDev: boolean): UsageChannel {
  if (isDev) return 'dev'
  if (channel === 'staging' || channel === 'nightly') return channel
  return 'production'
}

export function readUsageAppInfo(version: string, channel: string, isDev: boolean, build = ''): UsageAppInfo {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  const standalone =
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) ||
    (nav as (Navigator & { standalone?: boolean }) | undefined)?.standalone === true
  return {
    version,
    channel: mapUsageChannel(channel, isDev),
    platform: detectUsagePlatform(nav?.userAgent ?? '', nav?.maxTouchPoints ?? 0),
    standalone: Boolean(standalone),
    // Anything but 7 hex chars (e.g. the 'unknown' marker of a non-git build) is omitted.
    ...(USAGE_BUILD_RE.test(build) ? { build } : {}),
  }
}
