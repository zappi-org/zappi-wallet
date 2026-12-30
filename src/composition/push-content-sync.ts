/**
 * PushContentSync — keeps what the service worker needs to show a push's text up to date: the notify key and
 * the friends' names. It writes when the user has turned content on and push is on. Otherwise it clears and
 * throws the notify key away, so what friends sealed to it can no longer be opened by anyone; turning content
 * on again makes a new key, and the card carries it.
 *
 * The key is not made from the seed, so a locked wallet keeps the service worker current like an unlocked one.
 */

import { normalizePubkey } from '@/adapters/nostr/internal/nostr-crypto'
import type { PushContentFriend, PushContentState } from '@/adapters/runtime/push-content-store'
import type { PushUnit } from '@/adapters/runtime/push-db'
import type { Contact } from '@/core/domain/contact'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'
import type { InboxKeys } from './inbox-keys'

/** A change settles for this long before it is written, so a run of changes writes once. */
export const PUSH_CONTENT_SYNC_DELAY_MS = 500

export interface PushContentSyncDeps {
  settings: () => { pushNotificationsEnabled?: boolean; pushShowContent?: boolean; unitDisplay?: PushUnit }
  keys: Pick<InboxKeys, 'notifyCurrent' | 'notifyDiscard'>
  relation: Pick<RelationUseCase, 'list'>
  contacts: { list(): Promise<Contact[]> }
  store: { save(state: PushContentState): Promise<void>; clear(): Promise<void> }
  /** Calls `onChange` whenever the settings, the contacts, the friends or the keys may have changed; returns how to stop. */
  listen: (onChange: () => void) => () => void
  delayMs?: number
}

export class PushContentSync {
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopListening: (() => void) | null = null
  private running: Promise<void> = Promise.resolve()

  constructor(private readonly deps: PushContentSyncDeps) {}

  start(): void {
    if (this.stopListening) return
    this.stopListening = this.deps.listen(() => this.schedule())
    this.schedule()
  }

  /** Resolves when the writes that are waiting or have started have finished. */
  stop(): Promise<void> {
    this.stopListening?.()
    this.stopListening = null
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
      // A change still waiting its turn is written now, not dropped: turning content off must not be lost to a lock or a closing tab.
      this.running = this.running.then(() => this.write())
    }
    return this.running
  }

  private schedule(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    // Turning content off does not wait: the key is thrown away before the app can be closed on it.
    const { pushNotificationsEnabled, pushShowContent } = this.deps.settings()
    const delay = pushNotificationsEnabled && pushShowContent ? (this.deps.delayMs ?? PUSH_CONTENT_SYNC_DELAY_MS) : 0
    this.timer = setTimeout(() => {
      this.timer = null
      this.running = this.running.then(() => this.write())
    }, delay)
  }

  private async write(): Promise<void> {
    try {
      const { pushNotificationsEnabled, pushShowContent, unitDisplay } = this.deps.settings()
      if (!pushNotificationsEnabled || !pushShowContent) {
        this.deps.keys.notifyDiscard()
        return await this.deps.store.clear()
      }
      const secrets = [this.deps.keys.notifyCurrent().privateKeyHex]
      const friends = await this.friends()
      await this.deps.store.save({ secrets, friends, unit: unitDisplay ?? 'bip177' })
    } catch (error) {
      console.warn('[PushContent] could not update the service worker store:', error instanceof Error ? error.message : 'unknown')
    }
  }

  /** The people who are my friends, each with the name of the contact whose npub it is. */
  private async friends(): Promise<PushContentFriend[]> {
    const [relations, contacts] = await Promise.all([this.deps.relation.list(), this.deps.contacts.list()])
    const names = new Map<string, string>()
    for (const contact of contacts) {
      for (const address of contact.addresses) {
        if (address.type !== 'npub' && address.type !== 'nprofile') continue
        const pub = normalizePubkey(address.value)
        if (pub && !names.has(pub)) names.set(pub, contact.name)
      }
    }
    return relations.filter((r) => r.state === 'friend').map((r) => ({ pub: r.pubkey, name: names.get(r.pubkey) ?? null }))
  }
}
