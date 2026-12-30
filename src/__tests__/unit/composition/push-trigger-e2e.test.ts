/**
 * A payment to a friend, end to end across the app and the notification server, with the real code on both
 * sides (only the relay, the push service and the clock are faked):
 *   the friend's card carries a push target and a notify key
 *   -> I pay, the waker publishes a trigger to the relays named in the build setting
 *   -> the server opens the wrap and the target, as its listener does (the listener itself is tested in
 *      kkachi; importing it here would pull the server's types into the app's)
 *   -> the friend's service worker reads the push text and says who paid and how much.
 */
import { describe, expect, it, vi } from 'vitest'
import { generateSecretKey, getPublicKey, nip19, nip59 } from 'nostr-tools'
import { bytesToHex } from '@noble/hashes/utils.js'
import { openPushTarget, pushServerPubkey, sealPushTarget } from 'kkachi/push-target'
import { parsePushTrigger, PUSH_TRIGGER_KIND } from 'kkachi/trigger'
import type { NostrEvent } from '@/core/domain/nostr'
import type { StoredFriendCard } from '@/core/domain/contact-card'
import { readKkachiConfig } from '@/adapters/runtime/web-push.adapter'
import { NostrPushWaker } from '@/adapters/nostr/nostr-push-waker'
import { NostrPaymentTransport } from '@/adapters/nostr/nostr-payment-transport'
import { notifyKeyPairOf } from '@/adapters/nostr/internal/notify-key'
import { describePush } from '@/sw/push-content'

const NOW = 1_800_000_000_000
const serverSecret = generateSecretKey()
const serverPub = pushServerPubkey(serverSecret)
const SERVER_RELAYS = ['wss://relay-a.example', 'wss://relay-b.example']
const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64url')

const me = generateSecretKey()
const mePub = getPublicKey(me)
const friendPub = '1'.repeat(64)
const friendNotify = notifyKeyPairOf('0000000000000000000000000000000000000000000000000000000000000001')
const device = {
  endpoint: 'https://web.push.apple.com/QDevice',
  keys: { p256dh: b64url(Uint8Array.from([4, ...crypto.getRandomValues(new Uint8Array(64))])), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) },
}
const friendCard = {
  card: { v: 1, seq: 1, mints: [], relays: ['wss://friend.example'], expiresAt: NOW + 60_000, pushTarget: sealPushTarget(serverPub, device), notifyPub: friendNotify.publicKeyHex },
  receivedAt: NOW,
} as unknown as StoredFriendCard

describe('a payment wakes the friend, end to end', () => {
  it('shows the friend who paid and how much', async () => {
    // The build setting: the server's key and relays as one nprofile.
    const config = readKkachiConfig({
      VITE_KKACHI_SERVER_URL: 'https://k.example',
      VITE_KKACHI_VAPID_PUBLIC_KEY: 'k',
      VITE_KKACHI_SERVER_NPROFILE: nip19.nprofileEncode({ pubkey: serverPub, relays: SERVER_RELAYS }),
    })!

    const published: Array<{ event: NostrEvent; relays: string[] }> = []
    const gateway = {
      publishSignedTo: vi.fn(async (event: NostrEvent, relays: string[]) => void published.push({ event, relays })),
      sendGiftWrap: vi.fn(async () => ({}) as NostrEvent),
      queryEvents: vi.fn(async () => []),
    }
    const waker = new NostrPushWaker(gateway, { get: async () => friendCard }, {
      senderSecretHex: bytesToHex(me),
      serverPubkey: config.serverPubkey!,
      serverRelays: config.triggerRelays!,
      myRelays: () => [],
    }, () => NOW)
    const transport = new NostrPaymentTransport(
      gateway as never,
      async () => ({ mint: 'https://mint.example', unit: 'sat', proofs: [{ amount: 1000 }, { amount: 234 }] }) as never,
      { get: async () => friendCard },
      () => NOW,
      waker,
    )

    const paid = await transport.send({ recipientPubkey: friendPub, token: 'cashuA-test' })
    expect(paid.success).toBe(true)
    await vi.waitFor(() => expect(published).toHaveLength(1))
    expect(published[0]!.relays).toEqual(SERVER_RELAYS)

    // The server: opens the wrap, reads the trigger, opens the target to the friend's real subscription.
    const rumor = nip59.unwrapEvent(JSON.parse(JSON.stringify(published[0]!.event)), serverSecret)
    expect(rumor.kind).toBe(PUSH_TRIGGER_KIND)
    const trigger = parsePushTrigger(rumor.content)!
    expect(openPushTarget(serverSecret, trigger.target)).toEqual(device)
    expect(trigger.text).toBeDefined()
    const payload = { v: 3, c: trigger.text! }

    // The friend's service worker: their notify key and their friends (I am one).
    const friendView = (unit: 'bip177' | 'sats') => ({ secrets: [friendNotify.privateKeyHex], friends: [{ pub: mePub, name: '홍길동' }], seen: [], unit })
    expect(describePush(payload.c, friendView('sats'), NOW, 'ko-KR')?.title).toBe('홍길동 · 1,234 sats 입금')
    expect(describePush(payload.c, friendView('bip177'), NOW, 'ko-KR')?.title).toBe('홍길동 · ₿1,234 입금')

    // A stranger who is not their friend does not get a name shown for the same push.
    const stranger = describePush(payload.c, { secrets: [friendNotify.privateKeyHex], friends: [{ pub: '2'.repeat(64), name: '낯선 사람' }], seen: [] }, NOW, 'ko-KR')
    expect(stranger).toBeNull()
  })
})
