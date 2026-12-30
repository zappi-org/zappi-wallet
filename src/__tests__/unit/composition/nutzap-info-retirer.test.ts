import { describe, expect, it, vi } from 'vitest'
import { createNutZapInfoRetirer } from '@/composition/nutzap-info-retirer'

const PUBKEY = 'aabbcc'

function setup(over: { pubkey?: string | null; done?: string | null; deleteFn?: () => Promise<void> } = {}) {
  let done = over.done ?? null
  let pubkey: string | null = over.pubkey === undefined ? PUBKEY : over.pubkey
  const profile = { deleteNutZapInfo: vi.fn(over.deleteFn ?? (async () => {})) }
  const retire = createNutZapInfoRetirer({
    profile,
    getPubkey: () => pubkey,
    done: { get: () => done, set: (v) => { done = v } },
  })
  return { retire, profile, isDone: () => done !== null, signOut: () => { pubkey = null }, switchTo: (next: string) => { pubkey = next } }
}

describe('createNutZapInfoRetirer', () => {
  it('asks for the deletion of my 10019 and remembers it', async () => {
    const { retire, profile, isDone } = setup()

    await retire()

    expect(profile.deleteNutZapInfo).toHaveBeenCalledExactlyOnceWith(PUBKEY)
    expect(isDone()).toBe(true)
  })

  it('asks only once, however often it is called', async () => {
    const { retire, profile } = setup()

    await retire()
    await retire()
    await retire()

    expect(profile.deleteNutZapInfo).toHaveBeenCalledTimes(1)
  })

  it('asks nothing when it was already done in an earlier run', async () => {
    const { retire, profile } = setup({ done: '1' })

    await retire()

    expect(profile.deleteNutZapInfo).not.toHaveBeenCalled()
  })

  it('does nothing before the wallet has a Nostr key', async () => {
    const { retire, profile, isDone } = setup({ pubkey: null })

    await retire()

    expect(profile.deleteNutZapInfo).not.toHaveBeenCalled()
    expect(isDone()).toBe(false)
  })

  it('does not remember a deletion that failed, so the next call tries again, and does not throw', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const deleteFn = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
    const { retire, profile, isDone } = setup({ deleteFn })

    await expect(retire()).resolves.toBeUndefined()
    expect(isDone()).toBe(false)
    await retire()

    expect(profile.deleteNutZapInfo).toHaveBeenCalledTimes(2)
    expect(isDone()).toBe(true)
  })

  it('does not remember the deletion when the wallet was logged out while the relays were being asked', async () => {
    let finish!: () => void
    const { retire, isDone, signOut } = setup({ deleteFn: () => new Promise<void>((r) => { finish = r }) })

    const asking = retire()
    signOut()
    finish()
    await asking

    expect(isDone()).toBe(false)
  })

  it('does not remember it for another account that logged in meanwhile', async () => {
    let finish!: () => void
    const { retire, isDone, switchTo } = setup({ deleteFn: () => new Promise<void>((r) => { finish = r }) })

    const asking = retire()
    switchTo('ddeeff')
    finish()
    await asking

    expect(isDone()).toBe(false)
  })

  it('asks once when two calls come together', async () => {
    let finish!: () => void
    const deleteFn = () => new Promise<void>((r) => { finish = r })
    const { retire, profile } = setup({ deleteFn })

    const first = retire()
    const second = retire()
    finish()
    await Promise.all([first, second])

    expect(profile.deleteNutZapInfo).toHaveBeenCalledTimes(1)
  })
})
