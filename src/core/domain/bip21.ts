import { Err, Ok, type Result } from './result'

/** BIP21 bitcoin: URI parsing — pure domain, does not validate the address. */

export type Bip21ErrorCode =
  | 'NOT_BIP21'
  | 'EMPTY_ADDRESS'
  | 'INVALID_AMOUNT'
  | 'UNSUPPORTED_REQUIRED_PARAM'

export interface ParsedBip21 {
  address: string
  amountSats?: number
  label?: string
  message?: string
}

const SCHEME = 'bitcoin:'
const AMOUNT_PATTERN = /^\d+(\.\d{1,8})?$/
export const MAX_AMOUNT_SATS = 2_100_000_000_000_000 // Bitcoin supply cap

export function parseBip21(uri: string): Result<ParsedBip21, { code: Bip21ErrorCode }> {
  if (uri.slice(0, SCHEME.length).toLowerCase() !== SCHEME) return Err({ code: 'NOT_BIP21' })
  const rest = uri.slice(SCHEME.length)
  if (rest.startsWith('//')) return Err({ code: 'NOT_BIP21' })

  const queryStart = rest.indexOf('?')
  const address = queryStart === -1 ? rest : rest.slice(0, queryStart)
  if (address === '') return Err({ code: 'EMPTY_ADDRESS' })

  const params = new Map<string, string>()
  let sawAmount = false
  if (queryStart !== -1) {
    for (const segment of rest.slice(queryStart + 1).split('&')) {
      if (segment === '') continue
      const eq = segment.indexOf('=')
      let key: string
      let value: string
      try {
        key = decodeURIComponent(eq === -1 ? segment : segment.slice(0, eq))
        value = eq === -1 ? '' : decodeURIComponent(segment.slice(eq + 1))
      } catch {
        return Err({ code: 'NOT_BIP21' })
      }
      // Duplicate amounts are ambiguous (BIP21 forbids them).
      if (key === 'amount') {
        if (sawAmount) return Err({ code: 'INVALID_AMOUNT' })
        sawAmount = true
      }
      params.set(key, value)
    }
  }

  for (const key of params.keys()) {
    if (key.startsWith('req-')) return Err({ code: 'UNSUPPORTED_REQUIRED_PARAM' })
  }

  const parsed: ParsedBip21 = { address }
  const amount = params.get('amount')
  if (amount !== undefined) {
    const sats = amountToSats(amount)
    if (sats === undefined) return Err({ code: 'INVALID_AMOUNT' })
    parsed.amountSats = sats
  }
  const label = params.get('label')
  if (label !== undefined) parsed.label = label
  const message = params.get('message')
  if (message !== undefined) parsed.message = message

  return Ok(parsed)
}

/** String arithmetic only: floating point would lose precision and round sats. */
function amountToSats(amount: string): number | undefined {
  if (!AMOUNT_PATTERN.test(amount)) return undefined
  const [whole, fraction = ''] = amount.split('.')
  const sats = Number(whole + fraction.padEnd(8, '0'))
  return Number.isSafeInteger(sats) && sats > 0 && sats <= MAX_AMOUNT_SATS ? sats : undefined
}

export interface Bip21FormatOptions {
  amountSats?: number
  label?: string
  message?: string
}

/**
 * Builds a BIP21 uri. Throws RangeError for an unusable amount: callers must
 * validate user input, so a bad amount is a programming error here.
 */
export function formatBip21(address: string, opts: Bip21FormatOptions = {}): string {
  const params: string[] = []
  if (opts.amountSats !== undefined) {
    if (
      !Number.isSafeInteger(opts.amountSats) ||
      opts.amountSats <= 0 ||
      opts.amountSats > MAX_AMOUNT_SATS
    ) {
      throw new RangeError(`Invalid BIP21 amount: ${opts.amountSats}`)
    }
    params.push(`amount=${satsToBtc(opts.amountSats)}`)
  }
  // Empty label/message carry no information, and parseBip21 would return ''.
  if (opts.label) params.push(`label=${encodeURIComponent(opts.label)}`)
  if (opts.message) params.push(`message=${encodeURIComponent(opts.message)}`)
  return params.length > 0 ? `${SCHEME}${address}?${params.join('&')}` : `${SCHEME}${address}`
}

/** Integer division/modulo on the sats number: no floats, no exponent, no trailing zeros. */
function satsToBtc(sats: number): string {
  const whole = Math.floor(sats / 100_000_000)
  const fraction = String(sats - whole * 100_000_000).padStart(8, '0').replace(/0+$/, '')
  return fraction === '' ? String(whole) : `${whole}.${fraction}`
}
