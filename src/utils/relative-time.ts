/** Short time phrases for the inbox, in the user's language without a word list: the browser knows the units. */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "3 days", "23 hours" or "5 minutes": the largest unit that fits, at least one minute. */
export function durationLabel(ms: number, language: string): string {
  const [n, unit] = ms >= DAY ? [Math.floor(ms / DAY), 'day'] : ms >= HOUR ? [Math.floor(ms / HOUR), 'hour'] : [Math.max(1, Math.floor(ms / MINUTE)), 'minute']
  return new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).format(n)
}

/** "just now", "3 hours ago", "yesterday". */
export function agoLabel(elapsedMs: number, language: string): string {
  const formatter = new Intl.RelativeTimeFormat(language, { numeric: 'auto' })
  if (elapsedMs < MINUTE) return formatter.format(0, 'second')
  if (elapsedMs < HOUR) return formatter.format(-Math.floor(elapsedMs / MINUTE), 'minute')
  if (elapsedMs < DAY) return formatter.format(-Math.floor(elapsedMs / HOUR), 'hour')
  return formatter.format(-Math.floor(elapsedMs / DAY), 'day')
}
