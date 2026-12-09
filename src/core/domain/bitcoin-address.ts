import { Err, Ok, type Result } from './result'

/**
 * Bitcoin address parsing (BIP173 bech32, BIP350 bech32m, base58check) — pure domain:
 * no I/O, no packages. sha256 is injected because base58check needs a hash and the
 * domain may not import crypto libraries.
 */

export type BitcoinNetwork = 'mainnet' | 'regtest'
export type BitcoinAddressType = 'p2pkh' | 'p2sh' | 'p2wpkh' | 'p2wsh' | 'p2tr'

export type BitcoinAddressErrorCode =
  | 'EMPTY'
  | 'INVALID_FORMAT'
  | 'INVALID_CHECKSUM'
  | 'UNSUPPORTED_TYPE'
  | 'NETWORK_NOT_SUPPORTED'
  | 'NETWORK_NOT_ALLOWED'

export interface ParsedBitcoinAddress {
  address: string
  network: BitcoinNetwork
  type: BitcoinAddressType
}

export interface BitcoinAddressError {
  code: BitcoinAddressErrorCode
  network?: BitcoinNetwork
}

export interface BitcoinAddressDeps {
  /**
   * Must be synchronous and return the raw 32 digest bytes as a Uint8Array (not hex,
   * not a Promise) — otherwise every base58 address reports INVALID_CHECKSUM.
   */
  sha256: (bytes: Uint8Array) => Uint8Array
}

export interface ParseBitcoinAddressOptions {
  allowedNetworks?: readonly BitcoinNetwork[]
}

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
const BECH32_CONST = 1
const BECH32M_CONST = 0x2bc830a3
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const BASE58_PATTERN = /^[1-9A-HJ-NP-Za-km-z]+$/
const NETWORK_HRPS = new Set(['bc', 'bcrt', 'tb'])
const MAX_ADDRESS_LENGTH = 90

function fail(
  code: BitcoinAddressErrorCode,
  network?: BitcoinNetwork,
): Result<never, BitcoinAddressError> {
  return Err(network ? { code, network } : { code })
}

/**
 * Parses a mainnet/regtest Bitcoin address. `address` in the result is the canonical
 * form to persist/send (bech32 lowercased, base58 unchanged).
 */
export function parseBitcoinAddress(
  input: string,
  deps: BitcoinAddressDeps,
  options: ParseBitcoinAddressOptions = {},
): Result<ParsedBitcoinAddress, BitcoinAddressError> {
  const address = input.trim()
  if (address === '') return fail('EMPTY')
  if (address.length > MAX_ADDRESS_LENGTH) return fail('INVALID_FORMAT')

  const sep = bech32Separator(address)
  // shortcut: an unknown hrp that is also base58-shaped is routed to base58 and may
  // report INVALID_CHECKSUM instead; revisit if such hrps ever need a distinct code.
  const parsed =
    sep !== -1 &&
    (NETWORK_HRPS.has(address.slice(0, sep).toLowerCase()) || !BASE58_PATTERN.test(address))
      ? parseBech32(address, sep)
      : BASE58_PATTERN.test(address)
        ? parseBase58(address, deps)
        : fail('INVALID_FORMAT')
  if (!parsed.ok) return parsed

  const allowed = options.allowedNetworks ?? ['mainnet']
  if (!allowed.includes(parsed.value.network)) {
    return fail('NETWORK_NOT_ALLOWED', parsed.value.network)
  }
  return parsed
}

/** Index of the hrp/data separator, or -1 when the string is not bech32-shaped. */
function bech32Separator(address: string): number {
  const sep = address.indexOf('1')
  if (sep < 1) return -1
  const hrp = address.slice(0, sep)
  return /^[a-zA-Z]+$/.test(hrp) ? sep : -1
}

function parseBech32(
  address: string,
  sep: number,
): Result<ParsedBitcoinAddress, BitcoinAddressError> {
  const lowered = address.toLowerCase()
  // Mixed case is ambiguous: BIP173 forbids it, QR codes use all-uppercase.
  if (address !== lowered && address !== address.toUpperCase()) return fail('INVALID_FORMAT')

  const hrp = lowered.slice(0, sep)
  const values: number[] = []
  for (const ch of lowered.slice(sep + 1)) {
    const v = BECH32_CHARSET.indexOf(ch)
    if (v === -1) return fail('INVALID_FORMAT')
    values.push(v)
  }

  const checksumInput: number[] = []
  for (const ch of hrp) checksumInput.push(ch.charCodeAt(0) >> 5)
  checksumInput.push(0)
  for (const ch of hrp) checksumInput.push(ch.charCodeAt(0) & 31)
  for (const v of values) checksumInput.push(v)
  const check = polymod(checksumInput)
  const isBech32 = check === BECH32_CONST
  const isBech32m = check === BECH32M_CONST
  if (!isBech32 && !isBech32m) return fail('INVALID_CHECKSUM')

  if (!NETWORK_HRPS.has(hrp)) return fail('INVALID_FORMAT')
  if (hrp === 'tb') return fail('NETWORK_NOT_SUPPORTED')
  const network: BitcoinNetwork = hrp === 'bc' ? 'mainnet' : 'regtest'

  if (values.length < 7) return fail('INVALID_FORMAT')
  const version = values[0]
  const program = convert5To8(values.slice(1, values.length - 6))
  if (program === null) return fail('INVALID_FORMAT')
  if (version > 16) return fail('UNSUPPORTED_TYPE')
  if (version === 0 ? !isBech32 : !isBech32m) return fail('INVALID_CHECKSUM')

  let type: BitcoinAddressType
  if (version === 0 && program.length === 20) type = 'p2wpkh'
  else if (version === 0 && program.length === 32) type = 'p2wsh'
  else if (version === 1 && program.length === 32) type = 'p2tr'
  else return fail('UNSUPPORTED_TYPE')

  return Ok({ address: lowered, network, type })
}

function polymod(values: readonly number[]): number {
  let chk = 1
  for (const v of values) {
    const top = chk >> 25
    chk = ((chk & 0x1ffffff) << 5) ^ v
    for (let i = 0; i < 5; i++) if ((top >> i) & 1) chk ^= BECH32_GEN[i]
  }
  return chk
}

/** BIP173 5->8 bit regrouping; null when the padding is invalid. */
function convert5To8(values: readonly number[]): number[] | null {
  let acc = 0
  let bits = 0
  const out: number[] = []
  for (const v of values) {
    acc = (acc << 5) | v
    bits += 5
    while (bits >= 8) {
      bits -= 8
      out.push((acc >> bits) & 0xff)
    }
  }
  if (bits > 0 && (bits >= 5 || ((acc << (8 - bits)) & 0xff) !== 0)) return null
  return out
}

function parseBase58(
  address: string,
  deps: BitcoinAddressDeps,
): Result<ParsedBitcoinAddress, BitcoinAddressError> {
  const bytes = base58Decode(address)
  if (bytes.length < 5) return fail('INVALID_FORMAT')

  const payloadLength = bytes.length - 4
  const checksum = deps.sha256(deps.sha256(bytes.subarray(0, payloadLength)))
  for (let i = 0; i < 4; i++) {
    if (checksum[i] !== bytes[payloadLength + i]) return fail('INVALID_CHECKSUM')
  }
  if (bytes.length !== 25) return fail('INVALID_FORMAT')

  const version = bytes[0]
  let network: BitcoinNetwork
  let type: BitcoinAddressType
  if (version === 0x00) {
    network = 'mainnet'
    type = 'p2pkh'
  } else if (version === 0x05) {
    network = 'mainnet'
    type = 'p2sh'
  } else if (version === 0x6f) {
    // testnet and signet share these version bytes with regtest and are indistinguishable.
    network = 'regtest'
    type = 'p2pkh'
  } else if (version === 0xc4) {
    network = 'regtest'
    type = 'p2sh'
  } else {
    return fail('UNSUPPORTED_TYPE')
  }
  return Ok({ address, network, type })
}

function base58Decode(address: string): Uint8Array {
  const digits: number[] = [0]
  for (const ch of address) {
    let carry = BASE58_ALPHABET.indexOf(ch)
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] * 58
      digits[i] = carry & 0xff
      carry >>= 8
    }
    while (carry > 0) {
      digits.push(carry & 0xff)
      carry >>= 8
    }
  }

  let leadingZeros = 0
  while (leadingZeros < address.length && address[leadingZeros] === '1') leadingZeros++
  const isZero = digits.length === 1 && digits[0] === 0
  if (isZero) return new Uint8Array(leadingZeros)

  const out = new Uint8Array(leadingZeros + digits.length)
  for (let i = 0; i < digits.length; i++) out[out.length - 1 - i] = digits[i]
  return out
}
