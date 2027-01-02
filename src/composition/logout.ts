/**
 * Logout = complete erasure of account data.
 *
 * The old logout deleted data piece-by-piece (settings, transactions, contacts…),
 * so it was vulnerable to enumeration drift; without a registry the funds DB (coco)
 * survived wholesale, and failures were silent, masquerading as success. This module
 * is the single source of the erasure policy.
 *
 * Order is a contract — key invariant: the mnemonic (wallet record) is the last
 * mutable step. If an earlier step (②③) fails anywhere, the wallet record survives,
 * so verifyPassword still works and the user can meaningfully retry logout (every
 * step is idempotent — deleting a missing DB succeeds instantly), and the app stays
 * on the lock screen so onboarding-inheritance is impossible. The reverse order
 * (mnemonic first) produces the worst half-state on failure: mnemonic destroyed +
 * plaintext bearer proofs left behind + retry impossible (NO_WALLET→wrongPin
 * misindication) + the next onboarded account inheriting the prior funds/history.
 *
 * ⊗ Legacy grace DB (before ⓪) — deletes the zappi-grace DB an older build may have
 *    left (or a still-open old-bundle tab may recreate); it holds a PIN-free
 *    decryptable mnemonic copy. Throws on failure so a half-completed wipe can never
 *    leave that copy beside a destroyed account. Repeated best-effort in a finally at
 *    the very end (logged; never masks the original error, never fakes success).
 * ⓪ Other-tab reload signal (first) — closes the window in which another tab's
 *    in-progress writes revive data mid-erasure. Reloaded tabs sit on lock/onboarding
 *    and don't open coco (coco init is post-unlock). ⑥ fires once more after erasure
 *    to catch tabs opened during it.
 * ① Stop this tab's writers — support.destroy() + registry.dispose() (keeps timers/
 *    sockets/watchers from reviving the DB during or after erasure). Await in-flight
 *    writes with a timeout; on failure retain account data for a safe retry. Erasure
 *    proceeds even with no registry (pre-bootstrap).
 * ② Delete funds DB (coco) — awaited with timeout (no silent success when blocked).
 * ③ Erase zappi DB — clear-first, delete-best-effort. (a) clear every table on the
 *    live connection (no version bump — can't be blocked by open tabs, dynamic
 *    enumeration avoids drift) → (b) db.delete() best-effort with timeout (data is
 *    already gone). Can't reverse: Dexie delete() closes its own connection first, so
 *    the fallback can't acquire one at timeout.
 * ④ Delete encrypted wallet (mnemonic, zappi-secure) — only after all data is gone.
 * ⑤ localStorage policy —
 *    Delete: passkey credentials + encrypted PIN (incl. legacy, via removePasskey),
 *          zappi-anchor (keeping it lets a different mnemonic skip full replay and
 *          miss funds), zappi-balance-cache (stale prior-account balance),
 *          zappi_last_alive_at, zappi-card-sent, zappi-mint-backup-sent, zappi-nutzap-info-retired (what was last sent or done) and zappi-inbox-epoch,
 *          the payout intro/notify "seen" flags.
 *    Keep: lockout·zappi_invite_* (brute-force defense is account-agnostic device
 *          defense), zappi-language (device preference), zappi.ks.* (device kill switch).
 * ⑥ broadcastSync('logout') re-send → ⑦ store reset. Page reload is the caller's
 *    (MainApp) responsibility.
 *
 * Failures in data-erasure steps (②③(a)④) surface via throw — no fake success.
 * SettingsScreen renders a throw as lock.errorOccurred (false is reserved for PIN error).
 */

import { getDatabase } from '@/adapters/storage/dexie/schema'
import {
  clearSwapOuts,
  countActiveSwapOuts,
  deleteSwapOutDatabase,
} from '@/adapters/storage/dexie/dexie-swap-out.store'
import { SwapOutActiveError } from '@/core/errors/swap-out'
import { deleteLegacyGraceDatabase } from '@/adapters/storage/legacy-grace-cleanup'
import { AnchorStoreAdapter } from '@/adapters/storage/anchor-store.adapter'
import { PushContentStore } from '@/adapters/runtime/push-content-store'
import { PushTargetCache } from '@/adapters/runtime/push-target-cache'
import { LocalInboxEpochStore } from '@/adapters/storage/inbox-epoch.store.adapter'
import { LocalNotifyKeyStore } from '@/adapters/storage/notify-key.store.adapter'
import { CARD_MISSED_KEY, CARD_SENT_KEY, MINT_BACKUP_SENT_KEY, NUTZAP_INFO_RETIRED_KEY, RELAY_LIST_SENT_KEY, SentFingerprintStore } from '@/adapters/storage/sent-fingerprint.store.adapter'
import { LocalStorageBalanceCache } from '@/adapters/cache/local-storage-balance-cache.adapter'
import { deleteCocoData } from '@/modules/cashu'
import { broadcastSync } from '@/utils/cross-tab-sync'
import { useAppStore } from '@/store'
import { STORAGE_KEYS } from '@/core/constants'
import { clearAllMyAddressCaches } from '@/ui/utils/my-address-cache'
import { setSwapOutIntroSeen } from '@/ui/utils/swap-out-intro'
import { setSwapOutNotifySeen } from '@/ui/utils/swap-out-notify'

const ZAPPI_DB_DELETE_TIMEOUT_MS = 5_000
/** The service worker's push store is small and best effort: a database that does not answer must not hold logout. */
const PUSH_CONTENT_CLEAR_TIMEOUT_MS = 2_000

export interface WipeAccountDeps {
  /** Delete the encrypted wallet record in zappi-secure */
  security: { deleteWallet(): Promise<void> }
  /** null = pre-bootstrap/locked — just means there are no writers to stop; erasure is unchanged */
  registry: { support: { destroy(): Promise<void> }; dispose(): void | Promise<void> } | null
  /** Remove passkey credentials + encrypted PIN (incl. legacy keys) — injected by the
   *  caller so composition doesn't import ui/services/passkey directly */
  removePasskey: () => void
  allowActiveSwapOuts?: boolean
}

export type WipeAccountOptions = Pick<WipeAccountDeps, 'allowActiveSwapOuts'>

export function bindWipeAccount(
  deps: Omit<WipeAccountDeps, 'allowActiveSwapOuts'>,
): (options?: WipeAccountOptions) => Promise<void> {
  return (options) => wipeAccountData({ ...deps, ...options })
}

export async function wipeAccountData(deps: WipeAccountDeps): Promise<void> {
  if (deps.allowActiveSwapOuts !== true) {
    let active: number
    try {
      active = await countActiveSwapOuts()
    } catch (e) {
      console.warn('[Logout] swap-out state is unknown — refusing to wipe:', e)
      throw new SwapOutActiveError()
    }
    if (active > 0) throw new SwapOutActiveError()
  }
  try {
    // Legacy grace DB (before every other step). The blob is a PIN-free decryptable
    // mnemonic copy an older build may have left — throw on failure: a half-completed
    // wipe must never leave it beside a destroyed account, and the user drops to a
    // retryable lock screen with all data still intact.
    await deleteLegacyGraceDatabase()

    // ⓪ Stop other tabs (reload) — blocks reviving writes from other tabs during the
    // erasure window. Residual window (accepted): if a user completes PIN entry in a
    // reloaded lock tab within the erasure window (~seconds), an empty coco DB can be
    // recreated, but ⑥'s re-send reloads that tab again.
    broadcastSync('logout')

    // ① Stop writers before erasure. A mint already in progress can still write
    // funds; on timeout retain the wallet and data so logout can safely be retried.
    if (deps.registry) {
      await deps.registry.support.destroy().catch((e) => {
        console.warn('[Logout] support.destroy failed — continuing wipe:', e)
      })
      await withTimeout(Promise.resolve(deps.registry.dispose()), 5_000, 'wallet writer shutdown')
    }

    // ② Funds DB (coco) — throw on failure; the wallet record still exists, so retry is possible
    await deleteCocoData()

    // ③ zappi DB — clear-first, delete-best-effort
    const db = getDatabase()
    await Promise.all(db.tables.map((table) => table.clear()))
    try {
      await withTimeout(db.delete(), ZAPPI_DB_DELETE_TIMEOUT_MS, 'zappi DB delete')
    } catch (e) {
      // Data already erased in (a) — log the degradation (empty schema shell remains) and continue
      console.warn('[Logout] zappi DB delete blocked/failed after clear (data already wiped):', e)
    }

    try {
      await clearSwapOuts()
      await withTimeout(
        deleteSwapOutDatabase(),
        ZAPPI_DB_DELETE_TIMEOUT_MS,
        'swap-out DB delete'
      )
    } catch (e) {
      console.warn('[Logout] swap-out DB wipe failed (best effort):', e)
    }

    // ④ Encrypted wallet (mnemonic) — the last mutable step; reaching here means account data is already gone
    await deps.security.deleteWallet()

    // ⑤ localStorage policy
    deps.removePasskey()
    new AnchorStoreAdapter().clearCachedAnchor()
    new LocalStorageBalanceCache().clear()
    // What friends and the mint backup were last sent: a new account must not skip its first send because of it.
    new SentFingerprintStore(CARD_SENT_KEY).clear()
    new SentFingerprintStore(CARD_MISSED_KEY).clear()
    // The sealed push target is for this account's subscription: a new account must not put it on its own card.
    new PushTargetCache().clear()
    // The notify key and my friends' names kept for the service worker: a new account must not read this one's pushes.
    await withTimeout(new PushContentStore().clear(), PUSH_CONTENT_CLEAR_TIMEOUT_MS, 'push content wipe').catch((e) =>
      console.warn('[Logout] push content wipe failed (best effort):', e),
    )
    new SentFingerprintStore(MINT_BACKUP_SENT_KEY).clear()
    new SentFingerprintStore(RELAY_LIST_SENT_KEY).clear()
    // The number of my receive key: a new account starts at the first key, not the old one's.
    new LocalInboxEpochStore().clear()
    // The key friends seal push text to: a new account must not be able to read this one's pushes.
    new LocalNotifyKeyStore().clear()
    new SentFingerprintStore(NUTZAP_INFO_RETIRED_KEY).clear()
    localStorage.removeItem(STORAGE_KEYS.LAST_ALIVE)
    // Per-account my-address caches — a new account must never inherit the
    // previous account's address when the server lookup fails.
    clearAllMyAddressCaches()
    // Payout intro / notification-consent "seen" flags: a new account on this device
    // must be offered both sheets again (the choice itself lives in the wiped settings).
    setSwapOutIntroSeen(false)
    setSwapOutNotifySeen(false)

    // ⑥ Reload any tabs that may have opened during erasure
    broadcastSync('logout')

    // ⑦ Store reset — prevents residue before reload
    useAppStore.getState().resetAll()
  } finally {
    // ⊗ Legacy grace DB again (last, best-effort): an old-bundle tab's unlock can
    // recreate zappi-grace after the first delete. Logged only — never masks the
    // original error and never fakes success.
    await deleteLegacyGraceDatabase().catch((e) => {
      console.warn('[Logout] Final grace DB delete failed:', e)
    })
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`))
    }, ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}
