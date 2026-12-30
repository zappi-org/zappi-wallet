import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateSecretKey, getPublicKey, nip59 } from 'nostr-tools'
import { bytesToHex } from '@noble/hashes/utils.js'
import { pushServerPubkey, sealPushTarget } from 'kkachi/push-target'
import { parsePushTrigger, PUSH_TRIGGER_KIND } from 'kkachi/trigger'
import type { NostrEvent } from '@/core/domain/nostr'
import type { ContactCard, StoredFriendCard } from '@/core/domain/contact-card'
import { NostrPushWaker, chooseTriggerRelays } from '@/adapters/nostr/nostr-push-waker'
import { notifyKeyPairOf } from '@/adapters/nostr/internal/notify-key'
import { openPushContent } from '@/adapters/nostr/internal/push-content'

const NOW = 1_800_000_000_000
const serverSecret = generateSecretKey()
const serverPub = pushServerPubkey(serverSecret)
const me = generateSecretKey()
const meHex = bytesToHex(me)
const mePub = getPublicKey(me)
const friendPub = 'f'.repeat(64)
const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64url')
const target = sealPushTarget(serverPub, {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  keys: { p256dh: b64url(Uint8Array.from([4, ...crypto.getRandomValues(new Uint8Array(64))])), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) },
})
const friendNotify = notifyKeyPairOf('0000000000000000000000000000000000000000000000000000000000000001')

const card = (over: Partial<ContactCard> = {}): StoredFriendCard =>
  ({ card: { v: 1, seq: 1, mints: [], relays: [], expiresAt: NOW + 1000, pushTarget: target, notifyPub: friendNotify.publicKeyHex, ...over } as ContactCard, receivedAt: NOW }) as StoredFriendCard

const SERVER_RELAYS = ['wss://a.example', 'wss://b.example']

function setup(opts: { stored?: StoredFriendCard | null; mine?: string[]; publish?: () => Promise<void> } = {}) {
  const published: Array<{ event: NostrEvent; relays: string[] }> = []
  const gateway = {
    publishSignedTo: vi.fn(async (event: NostrEvent, relays: string[]) => {
      await opts.publish?.()
      published.push({ event, relays })
    }),
  }
  const waker = new NostrPushWaker(
    gateway,
    { get: vi.fn(async () => (opts.stored === undefined ? card() : opts.stored)) },
    {
      senderSecretHex: meHex,
      serverPubkey: serverPub,
      serverRelays: SERVER_RELAYS,
      myRelays: () => opts.mine ?? [],
    },
    () => NOW,
  )
  return { waker, gateway, published }
}

describe('NostrPushWaker', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  it('sends the server a trigger that opens to the friend\'s target and a text only the friend can read', async () => {
    const { waker, published } = setup()
    await waker.wake({ recipientPubkey: friendPub, amountSats: 1500 })

    expect(published).toHaveLength(1)
    const { event, relays } = published[0]!
    expect(relays).toEqual(SERVER_RELAYS)
    expect(event.kind).toBe(1059)
    expect(event.created_at).toBe(NOW / 1000)
    expect(event.tags).toEqual([['p', serverPub]])

    const rumor = nip59.unwrapEvent(event as never, serverSecret)
    expect(rumor.kind).toBe(PUSH_TRIGGER_KIND)
    const trigger = parsePushTrigger(rumor.content)!
    expect(trigger.target).toBe(target)

    // The friend's device: its notify key opens the text and finds me as the sender, with the amount.
    const opened = openPushContent(friendNotify.privateKeyHex, [mePub, 'e'.repeat(64)], trigger.text!, NOW)
    expect(opened?.from).toBe(mePub)
    expect(opened?.content).toEqual({ sats: 1500 })
  })

  it('sends no text when the card has no notify key, so the device shows its fixed line', async () => {
    const { waker, published } = setup({ stored: card({ notifyPub: undefined }) })
    await waker.wake({ recipientPubkey: friendPub, amountSats: 10 })
    const trigger = parsePushTrigger(nip59.unwrapEvent(published[0]!.event as never, serverSecret).content)!
    expect(trigger.target).toBe(target)
    expect(trigger.text).toBeUndefined()
  })

  it('does nothing for a friend it cannot wake', async () => {
    for (const stored of [null, card({ pushTarget: undefined }), card({ expiresAt: NOW })]) {
      const { waker, gateway } = setup({ stored })
      await waker.wake({ recipientPubkey: friendPub, amountSats: 10 })
      expect(gateway.publishSignedTo).not.toHaveBeenCalled()
    }
  })

  it('prefers the server relays I use myself', async () => {
    const { waker, published } = setup({ mine: ['wss://B.example/', 'wss://elsewhere.example'] })
    await waker.wake({ recipientPubkey: friendPub, amountSats: 10 })
    expect(published[0]!.relays).toEqual(['wss://b.example'])
  })

  it('falls back to the rest of the server\'s relays when the ones I use do not take it', async () => {
    const tried: string[][] = []
    const gateway = {
      publishSignedTo: vi.fn(async (_e: NostrEvent, relays: string[]) => {
        tried.push(relays)
        if (relays.includes('wss://b.example')) throw new Error('refused')
      }),
    }
    const waker = new NostrPushWaker(gateway, { get: async () => card() }, { senderSecretHex: meHex, serverPubkey: serverPub, serverRelays: SERVER_RELAYS, myRelays: () => ['wss://b.example'] }, () => NOW)
    await waker.wake({ recipientPubkey: friendPub, amountSats: 10 })
    expect(tried).toEqual([['wss://b.example'], ['wss://a.example']])
  })

  it('never throws: a relay that refuses is only a warning', async () => {
    const { waker } = setup({ publish: async () => { throw new Error('no relay took it') } })
    await expect(waker.wake({ recipientPubkey: friendPub, amountSats: 10 })).resolves.toBeUndefined()
    expect(console.warn).toHaveBeenCalled()
  })

  it('still wakes without text when the amount cannot be sealed', async () => {
    const { waker, published } = setup()
    await waker.wake({ recipientPubkey: friendPub, amountSats: 0 })
    expect(parsePushTrigger(nip59.unwrapEvent(published[0]!.event as never, serverSecret).content)?.text).toBeUndefined()
  })
})

describe('chooseTriggerRelays', () => {
  it('puts the shared ones first, ignoring case and a trailing slash, and keeps the rest for later', () => {
    expect(chooseTriggerRelays(['wss://a.example', 'wss://b.example'], ['WSS://A.example/'])).toEqual({ first: ['wss://a.example'], rest: ['wss://b.example'] })
  })

  it('uses all of the server\'s relays when none are shared', () => {
    expect(chooseTriggerRelays(['wss://a.example'], ['wss://x.example'])).toEqual({ first: ['wss://a.example'], rest: [] })
    expect(chooseTriggerRelays(['wss://a.example'], [])).toEqual({ first: ['wss://a.example'], rest: [] })
  })
})
