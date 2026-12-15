import { describe, it, expect } from 'vitest'
import { sha256 } from '@noble/hashes/sha2.js'
import { parseBitcoinAddress } from '@/core/domain/bitcoin-address'
import type {
  BitcoinAddressErrorCode,
  BitcoinAddressType,
  BitcoinNetwork,
  ParseBitcoinAddressOptions,
} from '@/core/domain/bitcoin-address'

const BOTH = { allowedNetworks: ['mainnet', 'regtest'] } satisfies ParseBitcoinAddressOptions
const TYPES: BitcoinAddressType[] = ['p2pkh', 'p2sh', 'p2wpkh', 'p2wsh', 'p2tr']
const NETWORKS: BitcoinNetwork[] = ['mainnet', 'regtest']
const ERROR_CODES: BitcoinAddressErrorCode[] = [
  'EMPTY',
  'INVALID_FORMAT',
  'INVALID_CHECKSUM',
  'UNSUPPORTED_TYPE',
  'NETWORK_NOT_SUPPORTED',
  'NETWORK_NOT_ALLOWED',
]
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const BASE58_CHARSET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

const parse = (input: string, options?: ParseBitcoinAddressOptions) => parseBitcoinAddress(input, { sha256 }, options)

function expectOk(input: string, expected: { network: BitcoinNetwork; type: BitcoinAddressType; address?: string }, options?: ParseBitcoinAddressOptions) {
  expect(parse(input, options)).toEqual({
    ok: true,
    value: { address: expected.address ?? input.trim(), network: expected.network, type: expected.type },
  })
}

function expectErr(input: string, code: BitcoinAddressErrorCode, network?: BitcoinNetwork, options?: ParseBitcoinAddressOptions) {
  expect(parse(input, options)).toMatchObject({ ok: false, error: { code, ...(network && { network }) } })
}

// Last char replaced by the first charset char that is neither the original nor '1' (a trailing '1' is the bech32 separator).
function flipLast(addr: string, charset: string): string {
  const last = addr.slice(-1)
  return addr.slice(0, -1) + [...charset].find((c) => c !== last && c !== '1')
}

// Hard-coded base vectors (BIP173/BIP350 + regtest re-encodings)
const VALID = {
  mainnet: {
    p2pkh: '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH',
    p2sh: '3CNHUhP3uyB9EUtRLsmvFUmvGdjGdkTxJw',
    p2wpkh: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
    p2wsh: 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3',
    p2tr: 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0',
  },
  regtest: {
    p2pkh: 'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r',
    p2sh: '2N3vVYSK5XRgVSGWy21PnsRmBUywSQNdCsf',
    p2wpkh: 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080',
    p2wsh: 'bcrt1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qzf4jry',
    p2tr: 'bcrt1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqc8gma6',
  },
} satisfies Record<BitcoinNetwork, Record<BitcoinAddressType, string>>

const WELL_KNOWN: [string, string, BitcoinNetwork, BitcoinAddressType][] = [
  ['mainnet p2pkh', '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', 'mainnet', 'p2pkh'],
  ['mainnet p2sh', '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', 'mainnet', 'p2sh'],
  ['regtest bcrt1q p2wpkh', 'bcrt1q6rz28mcfaxtmd6v789l9rrlrusdprr9pz3cppk', 'regtest', 'p2wpkh'],
  ['regtest base58 n... p2pkh (testnet version byte)', 'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn', 'regtest', 'p2pkh'],
  ['regtest base58 2... p2sh (testnet version byte)', '2MzQwSSnBHWHqSAqtTVQ6v47XtaisrJa1Vc', 'regtest', 'p2sh'],
]

const TB = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'

// Every valid address as [name, address, network, type]
const ALL_VALID = [
  ...NETWORKS.flatMap((network) =>
    TYPES.map((type) => [`${network} ${type}`, VALID[network][type], network, type] as const),
  ),
  ...WELL_KNOWN,
]
const BECH32_VALID = ALL_VALID.filter(([, a]) => /^bcrt?1/.test(a))

const INVALID_FORMAT: [string, string][] = [
  ['mixed-case bech32', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3T4'],
  ['mixed-case bech32m', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jJ0'],
  ['illegal bech32 char b in data', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3tb'],
  ['illegal bech32 char i in data', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3ti'],
  ['illegal bech32 char o in data', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3to'],
  // the last '1' is the separator, so a trailing '1' leaves the data part empty
  ['trailing 1 (empty data part)', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f31'],
  ['regtest trailing 1 (empty data part)', 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt081'],
  ['too long (>90 chars)', `bc1q${'q'.repeat(100)}`],
  ['too long base58', `1${'B'.repeat(100)}`],
  ['unknown hrp with valid checksum', 'xx1qw508d6qejxtdg4y5r3zarvary0c5xw7kqnp0xc'],
  ['garbage string', 'not-an-address'],
  ['plain word', 'hello'],
  ['email address', 'alice@example.com'],
  ['bolt11-looking string', 'lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpuaztrnwngzn3kdzw5hydlzf03qdgm2hdq27cqv3agm2awhz5se903vruatfhq77w3ls4evs3ch9zw97j25emudupq63nyw24cg27h2rspfj9srp'],
  ['lnurl-looking string', 'lnurl1dp68gurn8ghj7um9wfmxjcm99e3k7mf0v9cxj0m385ekvcenxc6r2c35xvukxefcv5mkvv34x5ekzd3ev56nyd3hxqurzepexejxxepnxscrvwfnv9nxzcn9xq6xyefhvgcxxcmyxymnserxfq5fns'],
  ['bitcoin: URI with params', `bitcoin:${VALID.mainnet.p2wpkh}?amount=0.001`],
  ['bitcoin: URI without params', `bitcoin:${VALID.mainnet.p2pkh}`],
  ['base58 with illegal char 0', '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAM0'],
  ['base58 with illegal char O', '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMO'],
  ['base58 with illegal char I', '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMI'],
  ['base58 with illegal char l', '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMl'],
  ['base58 valid checksum but 24 bytes decoded', '13RJa7YdZQz3JHotw6gx1sco2AAPDrMZM'],
  ['address with inner whitespace', 'bc1qw508d6qejxtdg4y5r3zarvary0c5 xw7kv8f3t4'],
  ['v0 with an extra zero data word (BIP173 padding >= 5 bits)', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kqkhhp9x'],
  ['v0 32-byte program with non-zero padding bits', 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3p9waw3r'],
]

const INVALID_CHECKSUM: [string, string][] = [
  ['bech32 v0 flipped last char', flipLast(VALID.mainnet.p2wpkh, BECH32_CHARSET)],
  ['bech32m v1 flipped last char', flipLast(VALID.mainnet.p2tr, BECH32_CHARSET)],
  ['p2wsh flipped last char', flipLast(VALID.mainnet.p2wsh, BECH32_CHARSET)],
  ['regtest bech32 flipped last char', flipLast(VALID.regtest.p2wpkh, BECH32_CHARSET)],
  ['base58 p2pkh flipped last char', flipLast(VALID.mainnet.p2pkh, BASE58_CHARSET)],
  ['base58 p2sh flipped last char', flipLast(VALID.mainnet.p2sh, BASE58_CHARSET)],
  ['tb1 with flipped last char (checksum is verified before the network)', flipLast(TB, BECH32_CHARSET)],
  ['v1 program with bech32 (not bech32m) checksum', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqh2y7hd'],
  ['v0 program with bech32m checksum', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kemeawh'],
]

const UNSUPPORTED_TYPE: [string, string][] = [
  ['witness v2 program', 'bc1z0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq2tdauy'],
  ['witness v0 with 21-byte program', 'bc1qqurswpc8qurswpc8qurswpc8qurswpc8quy7q0fy'],
  ['witness v1 with 20-byte program', 'bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kj9wkru'],
  ['base58 with unknown version byte 0x30 (valid checksum)', 'LVuDpNCSSj6pQ7t9Pv6d6sUkLKoqDEVUnJ'],
]

describe('parseBitcoinAddress: valid addresses', () => {
  it.each(ALL_VALID)('accepts %s (%s)', (_name, address, network, type) => {
    expectOk(address, { network, type }, BOTH)
  })

  it('p2wsh vector is 62 chars', () => {
    expect(VALID.mainnet.p2wsh).toHaveLength(62)
  })

  it.each(BECH32_VALID)('canonicalises uppercase %s to lowercase', (_name, address, network, type) => {
    expectOk(address.toUpperCase(), { network, type, address }, BOTH)
  })

  it.each(ALL_VALID)('trims surrounding whitespace for %s', (_name, address, network, type) => {
    expectOk(`  ${address}\n\t`, { network, type, address }, BOTH)
  })

  it('leaves base58 addresses unchanged (case preserved)', () => {
    expectOk(VALID.mainnet.p2pkh, { network: 'mainnet', type: 'p2pkh', address: VALID.mainnet.p2pkh })
  })
})

describe('parseBitcoinAddress: allowedNetworks', () => {
  const regtest = Object.values(VALID.regtest)
  const mainnet = Object.values(VALID.mainnet)

  it.each(regtest)('regtest %s is NETWORK_NOT_ALLOWED by default', (address) => {
    expectErr(address, 'NETWORK_NOT_ALLOWED', 'regtest')
  })

  it.each(regtest)('regtest %s is NETWORK_NOT_ALLOWED when allowedNetworks is mainnet only', (address) => {
    expectErr(address, 'NETWORK_NOT_ALLOWED', 'regtest', { allowedNetworks: ['mainnet'] })
  })

  it.each(mainnet)('mainnet %s is NETWORK_NOT_ALLOWED when only regtest is allowed', (address) => {
    expectErr(address, 'NETWORK_NOT_ALLOWED', 'mainnet', { allowedNetworks: ['regtest'] })
  })

  it('an invalid regtest address reports the checksum error, not NETWORK_NOT_ALLOWED', () => {
    expectErr(flipLast(VALID.regtest.p2wpkh, BECH32_CHARSET), 'INVALID_CHECKSUM')
  })

  it.each([
    ['default options', undefined],
    ['regtest allowed', BOTH],
    ['only regtest allowed', { allowedNetworks: ['regtest'] } satisfies ParseBitcoinAddressOptions],
  ])('tb1 (testnet/signet) is NETWORK_NOT_SUPPORTED with %s', (_name, options) => {
    expect(parse(TB, options)).toMatchObject({ ok: false, error: { code: 'NETWORK_NOT_SUPPORTED' } })
  })
})

describe('parseBitcoinAddress: errors', () => {
  it.each(['', '   ', ' \n\t '])('EMPTY for %j', (input) => {
    expect(parse(input)).toEqual({ ok: false, error: { code: 'EMPTY' } })
  })

  it.each(INVALID_FORMAT)('INVALID_FORMAT: %s', (_name, input) => expectErr(input, 'INVALID_FORMAT', undefined, BOTH))
  it.each(INVALID_CHECKSUM)('INVALID_CHECKSUM: %s', (_name, input) => expectErr(input, 'INVALID_CHECKSUM', undefined, BOTH))
  it.each(UNSUPPORTED_TYPE)('UNSUPPORTED_TYPE: %s', (_name, input) => expectErr(input, 'UNSUPPORTED_TYPE', undefined, BOTH))

  it.each([
    ['unicode', 'bc1q\u{1F600}é中'],
    ['null byte', 'bc1q\u0000abc'],
    ['very long', 'q'.repeat(100_000)],
    ['only separators', '1111111111'],
    ['lone 1', '1'],
    ['lone bc1', 'bc1'],
  ])('edge input %s returns an error without throwing', (_name, input) => {
    expect(parse(input).ok).toBe(false)
  })
})

describe('parseBitcoinAddress: fuzz invariants', () => {
  // mulberry32: deterministic PRNG so the list never changes between runs
  function prng(seed: number): () => number {
    let a = seed
    return () => {
      a = (a + 0x6d2b79f5) | 0
      let t = Math.imul(a ^ (a >>> 15), 1 | a)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
  const alphabets = [
    'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    `${BECH32_CHARSET}1`,
    BASE58_CHARSET,
    ' \t\n:?&=%/@.-_+#~!',
    'bc1qp',
  ]
  const bases = [VALID.mainnet.p2wpkh, VALID.mainnet.p2tr, VALID.mainnet.p2pkh, VALID.regtest.p2wsh, TB]

  const rand = prng(20240601)
  const pick = <T>(xs: readonly T[] | string) => xs[Math.floor(rand() * xs.length)] as T
  const inputs = Array.from({ length: 200 }, (_, i) => {
    if (i % 4 === 3) {
      const base = pick(bases)
      const pos = Math.floor(rand() * base.length)
      return base.slice(0, pos) + pick(alphabets[0]) + base.slice(pos + 1)
    }
    const alphabet = pick(alphabets)
    let s = i % 4 === 1 ? 'bc1' : ''
    for (let n = Math.floor(rand() * 120); n > 0; n--) s += pick(alphabet)
    return s
  })

  it('every fixed input yields a canonical ok value or a documented error code', () => {
    expect(inputs).toHaveLength(200)
    inputs.forEach((s, i) => {
      const msg = `input #${i}: ${JSON.stringify(s)}`
      const r = parse(s, BOTH)
      if (r.ok) {
        const trimmed = s.trim()
        const canonical = /^bcrt?1/i.test(trimmed) ? trimmed.toLowerCase() : trimmed
        expect(r.value.address, msg).toBe(canonical)
        expect(NETWORKS, msg).toContain(r.value.network)
        expect(TYPES, msg).toContain(r.value.type)
      } else {
        expect(ERROR_CODES, msg).toContain(r.error.code)
      }
    })
  })
})
