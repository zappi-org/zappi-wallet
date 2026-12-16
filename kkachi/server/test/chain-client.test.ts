import { describe, expect, test } from 'bun:test'
import { createEsploraClient } from '../src/chain-client.ts'

type Call = { url: string }

function fakeFetch(routes: Record<string, () => Response>, calls: Call[] = []): typeof fetch {
  return (async (input: Request | string | URL) => {
    const url = String(input)
    calls.push({ url })
    const path = url.replace('https://chain.test/api', '')
    const route = routes[path]
    return route ? route() : new Response('not found', { status: 404 })
  }) as unknown as typeof fetch
}

const HASH = 'a'.repeat(64)
const TXID = 'c'.repeat(64)

describe('esplora chain client', () => {
  test('reads the tip height as plain text', async () => {
    const client = createEsploraClient('https://chain.test/api', {
      fetch: fakeFetch({ '/blocks/tip/height': () => new Response('840000') }),
    })
    expect(await client.tipHeight()).toBe(840000)
  })

  test('lists script hash transactions, keeping only the fields the server needs', async () => {
    const calls: Call[] = []
    const client = createEsploraClient('https://chain.test/api/', {
      fetch: fakeFetch(
        {
          [`/scripthash/${HASH}/txs`]: () =>
            Response.json([
              { txid: 't1', vin: [], vout: [], status: { confirmed: true, block_height: 5, block_hash: 'x' } },
              { txid: 't2', status: { confirmed: false } },
            ]),
        },
        calls,
      ),
    })
    expect(await client.scripthashTxs(HASH)).toEqual([
      { txid: 't1', status: { confirmed: true, block_height: 5 } },
      { txid: 't2', status: { confirmed: false } },
    ])
    // trailing slash on the base URL is tolerated
    expect(calls[0]?.url).toBe(`https://chain.test/api/scripthash/${HASH}/txs`)
  })

  test('a txid the API does not know is undefined, not an error', async () => {
    const client = createEsploraClient('https://chain.test/api', { fetch: fakeFetch({}) })
    expect(await client.txStatus(TXID)).toBeUndefined()
  })

  test('returns a known txid status', async () => {
    const client = createEsploraClient('https://chain.test/api', {
      fetch: fakeFetch({
        [`/tx/${TXID}/status`]: () => Response.json({ confirmed: true, block_height: 9, block_hash: 'h', block_time: 1 }),
      }),
    })
    expect(await client.txStatus(TXID)).toEqual({ confirmed: true, block_height: 9 })
  })

  test('server errors and malformed bodies throw so the caller retries later', async () => {
    const boom = createEsploraClient('https://chain.test/api', {
      fetch: fakeFetch({ '/blocks/tip/height': () => new Response('x', { status: 503 }) }),
    })
    await expect(boom.tipHeight()).rejects.toThrow()
    const junk = createEsploraClient('https://chain.test/api', {
      fetch: fakeFetch({ '/blocks/tip/height': () => new Response('not a number') }),
    })
    await expect(junk.tipHeight()).rejects.toThrow()
    const badList = createEsploraClient('https://chain.test/api', {
      fetch: fakeFetch({ [`/scripthash/${HASH}/txs`]: () => Response.json({ nope: 1 }) }),
    })
    await expect(badList.scripthashTxs(HASH)).rejects.toThrow()
  })

  test('refuses ids that are not 64-hex before building a URL', async () => {
    const client = createEsploraClient('https://chain.test/api', { fetch: fakeFetch({}) })
    await expect(client.scripthashTxs('../x')).rejects.toThrow(TypeError)
    await expect(client.txStatus('nope')).rejects.toThrow(TypeError)
  })
})
