/**
 * coco-sdk init failure handling with the REAL coco-indexeddb on fake-indexeddb.
 * A v17 database holding a melt operation with unparsable methodDataJson makes the
 * 2.0 upgrade (v28) throw. A failed init must not be cached and must release its
 * Dexie connection so a retry starts clean.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Dexie from 'dexie'
import { V17 } from '@/__tests__/mocks/coco-v17-fixture'

const DB_NAME = 'zappi-coco-wallet'

const spies = vi.hoisted(() => ({
  instances: [] as Array<{ db: { isOpen(): boolean } }>,
  initializeCoco: vi.fn(),
}))

vi.mock('@cashu/coco-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@cashu/coco-core')>()
  spies.initializeCoco.mockImplementation(actual.initializeCoco)
  return { ...actual, initializeCoco: spies.initializeCoco }
})

vi.mock('@cashu/coco-indexeddb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@cashu/coco-indexeddb')>()
  class SpyRepos extends actual.IndexedDbRepositories {
    constructor(o: ConstructorParameters<typeof actual.IndexedDbRepositories>[0]) {
      super(o)
      spies.instances.push(this)
    }
  }
  return { ...actual, IndexedDbRepositories: SpyRepos }
})

vi.mock('@/modules/cashu/internal/seed-getter', () => ({
  getSeed: vi.fn(async () => new Uint8Array(64)),
}))

vi.mock('@/modules/cashu/internal/logger', () => ({
  cocoLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

async function seedBadV17(): Promise<void> {
  const raw = new Dexie(DB_NAME)
  raw.version(17).stores(V17)
  await raw.open()
  await raw.table('coco_cashu_melt_operations').put({
    id: 'bad', state: 'executing', mintUrl: 'https://mint.example.com', createdAt: 1, updatedAt: 1,
    method: 'bolt11', quoteId: 'q', amount: 10, fee_reserve: 1, methodDataJson: '{bad',
  })
  raw.close()
}

async function loadSdk() {
  vi.resetModules()
  return import('@/modules/cashu/internal/coco-sdk')
}

describe('coco-sdk getCocoManager — failed init', () => {
  beforeEach(async () => {
    spies.instances.length = 0
    spies.initializeCoco.mockClear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await Dexie.delete(DB_NAME)
  })
  afterEach(async () => {
    for (const i of spies.instances) (i.db as unknown as { close(): void }).close()
    vi.restoreAllMocks()
    await Dexie.delete(DB_NAME)
  })

  it('a failed init is not cached: retry re-runs init on a fresh connection, old one closed', async () => {
    await seedBadV17()
    const sdk = await loadSdk()

    const first = await sdk.getCocoManager().catch((e: Error) => e)
    expect(first).toBeInstanceOf(Error)
    expect(spies.instances).toHaveLength(1)
    expect(spies.initializeCoco).toHaveBeenCalledTimes(1)
    expect(spies.instances[0].db.isOpen()).toBe(false)
    expect(sdk.isCocoInitialized()).toBe(false)

    const second = await sdk.getCocoManager().catch((e: Error) => e)
    expect(second).toBeInstanceOf(Error)
    expect(second).not.toBe(first) // not the cached rejection
    expect((second as Error).name).toBe((first as Error).name)
    expect(spies.instances).toHaveLength(2)
    expect(spies.instances[1]).not.toBe(spies.instances[0])
    expect(spies.initializeCoco).toHaveBeenCalledTimes(2)
    expect(spies.instances[1].db.isOpen()).toBe(false)
  })

  it('two concurrent callers during one failing init share it: same error name, init ran once', async () => {
    await seedBadV17()
    const sdk = await loadSdk()
    const [a, b] = await Promise.all([
      sdk.getCocoManager().catch((e: Error) => e),
      sdk.getCocoManager().catch((e: Error) => e),
    ])
    expect(a).toBeInstanceOf(Error)
    expect(b).toBeInstanceOf(Error)
    expect((b as Error).name).toBe((a as Error).name)
    expect(spies.initializeCoco).toHaveBeenCalledTimes(1)
    expect(spies.instances).toHaveLength(1)
  })

  it('a successful init after a failure yields a working manager on a good database', async () => {
    await seedBadV17()
    const sdk = await loadSdk()
    await expect(sdk.getCocoManager()).rejects.toBeDefined()

    await Dexie.delete(DB_NAME) // stand-in for the data being repaired
    const manager = await sdk.getCocoManager()
    expect(manager).toBeDefined()
    expect(sdk.isCocoInitialized()).toBe(true)
    expect(spies.instances).toHaveLength(2)
    await sdk.resetCocoManager()
  })

  it('success path: repeated calls return the same cached manager, init runs once', async () => {
    const sdk = await loadSdk()
    const a = await sdk.getCocoManager()
    const b = await sdk.getCocoManager()
    expect(b).toBe(a)
    expect(spies.initializeCoco).toHaveBeenCalledTimes(1)
    expect(spies.instances).toHaveLength(1)
    await sdk.resetCocoManager()
  })
})
