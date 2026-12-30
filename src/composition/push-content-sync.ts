/**
 * PushContentSync — keeps what the service worker needs to show a push's text up to date: the notify keys and
 * the friends' names. It writes when the user has turned content on and push is on, and clears otherwise.
 *
 * While the wallet has no seed (locked, or not yet restored) there are no keys: it leaves what is there alone
 * rather than clearing, so a locked app does not forget how to read a push. Turning content off or logging
 * out is what clears.
 */

import { normalizePubkey } from '@/adapters/nostr/internal/nostr-crypto'
import type { PushContentFriend, PushContentState } from '@/adapters/runtime/push-content-store'
import type { Contact } from '@/core/domain/contact'
import type { RelationUseCase } from '@/core/ports/driving/relation.usecase'
import type { InboxKeys } from './inbox-keys'

/** A change settles for this long before it is written, so a run of changes writes once. */
export const PUSH_CONTENT_SYNC_DELAY_MS = 500

export interface PushContentSyncDeps {
  settings: () => { pushNotificationsEnabled?: boolean; pushShowContent?: boolean }
  keys: Pick<InboxKeys, 'notifyCurrent' | 'notifyRetired'>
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
    this.timer = setTimeout(() => {
      this.timer = null
      this.running = this.running.then(() => this.write())
    }, this.deps.delayMs ?? PUSH_CONTENT_SYNC_DELAY_MS)
  }

  private async write(): Promise<void> {
    try {
      const { pushNotificationsEnabled, pushShowContent } = this.deps.settings()
      if (!pushNotificationsEnabled || !pushShowContent) return await this.deps.store.clear()
      const current = this.deps.keys.notifyCurrent()
      if (!current) return
      const secrets = [current, ...this.deps.keys.notifyRetired()].map((k) => k.privateKeyHex)
      const friends = await this.friends()
      await this.deps.store.save({ secrets, friends })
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
