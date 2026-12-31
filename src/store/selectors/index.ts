import type { AppState } from '@/store'
import { isSameMintUrl } from '@/core/domain/mint-url'
import { isPayoutStageTerminal } from '@/core/domain/swap-out'
import type { SwapOutView } from '@/core/ports/driving/swap-out.usecase'

// ===== Wallet Selectors =====

export const selectBalance = (state: AppState) => state.balance
export const selectTotalBalance = (state: AppState) => state.balance.total
export const selectBalanceByMint = (state: AppState) => state.balance.byMint
export const selectIsLoadingBalance = (state: AppState) => state.isLoadingBalance

export function spendableByMint(
  balanceByMint: Record<string, number>,
  inFlightByMint: Record<string, number>,
): Record<string, number> {
  const spendable: Record<string, number> = {}
  for (const [mintUrl, balance] of Object.entries(balanceByMint)) {
    spendable[mintUrl] = Math.max(0, balance - (inFlightByMint[mintUrl] ?? 0))
  }
  return spendable
}

/**
 * The mints a payment can be sent from: the configured ones that hold something to spend.
 * Sharing a mint with the recipient only helps when I have funds there, so "which mints do we both use"
 * must be asked of these. With nothing to spend anywhere, the configured list stands, so the send
 * can still say the balance is too low rather than that no way to pay was found.
 */
export function mintsToSendFrom(
  configuredMints: string[],
  balanceByMint: Record<string, number>,
  inFlightByMint: Record<string, number>,
): string[] {
  const spendable = spendableByMint(balanceByMint, inFlightByMint)
  const funded = configuredMints.filter((url) =>
    Object.entries(spendable).some(([mint, amount]) => amount > 0 && isSameMintUrl(mint, url)),
  )
  return funded.length > 0 ? funded : configuredMints
}

export function spendableTotal(
  balanceByMint: Record<string, number>,
  inFlightByMint: Record<string, number>,
): number {
  return Object.values(spendableByMint(balanceByMint, inFlightByMint)).reduce(
    (sum, amount) => sum + amount,
    0,
  )
}

export const selectSwapOutInFlight = (state: AppState) =>
  state.swapOutInFlightByMint
export const selectSwapOuts = (state: AppState) => state.swapOuts

export function isSwapOutPending(payout: SwapOutView): boolean {
  return !isPayoutStageTerminal(payout.stage) || payout.hasOpenPayments
}

const NO_SWAP_OUTS: SwapOutView[] = []
const pendingSwapOutsMemo: {
  source: SwapOutView[] | null
  result: SwapOutView[]
} = { source: null, result: NO_SWAP_OUTS }

export function selectPendingSwapOuts(state: AppState): SwapOutView[] {
  const source = state.swapOuts ?? NO_SWAP_OUTS
  if (source !== pendingSwapOutsMemo.source) {
    pendingSwapOutsMemo.source = source
    pendingSwapOutsMemo.result = source
      .filter(isSwapOutPending)
      .sort((a, b) => b.createdAt - a.createdAt)
  }
  return pendingSwapOutsMemo.result
}

export const selectSwapOutById = (id: string | null) => (state: AppState) =>
  id === null
    ? null
    : (state.swapOuts ?? NO_SWAP_OUTS).find((payout) => payout.id === id) ?? null
export const selectSpendableTotalBalance = (state: AppState) =>
  spendableTotal(state.balance.byMint, state.swapOutInFlightByMint)

// ===== Network Selectors =====

export const selectNetworkState = (state: AppState) => state.networkState
export const selectIsOnline = (state: AppState) => state.networkState === 'ONLINE'
export const selectIsOffline = (state: AppState) => state.networkState === 'OFFLINE'
export const selectIsSyncing = (state: AppState) => state.networkState === 'SYNCING'
export const selectConnectedRelays = (state: AppState) => state.connectedRelays
export const selectConnectedRelayCount = (state: AppState) => state.connectedRelays.length

// ===== Sync Selectors =====

export const selectSyncState = (state: AppState) => state.syncState
export const selectLastSyncAt = (state: AppState) => state.lastSyncAt
export const selectAnchor = (state: AppState) => state.anchor
export const selectPendingRetries = (state: AppState) => state.pendingRetries
export const selectFailedIncomingsCount = (state: AppState) => state.failedIncomingsCount
export const selectPendingIncomingReviews = (state: AppState) => state.pendingIncomingReviews
/** Tokens still waiting for the user; a held one is theirs to take later and is not counted. */
const waitingReviewCount = (state: AppState) => state.pendingIncomingReviews.filter((r) => !r.held).length
export const selectHasPendingItems = (state: AppState) =>
  state.pendingRetries > 0 || state.failedIncomingsCount > 0 || waitingReviewCount(state) > 0

// ===== UI Selectors =====

export const selectIsLocked = (state: AppState) => state.isLocked
export const selectIsUnlocking = (state: AppState) => state.isUnlocking
export const selectToasts = (state: AppState) => state.toasts
export const selectModal = (state: AppState) => state.modal
export const selectIsModalOpen = (state: AppState) => state.modal.isOpen
export const selectIsInitializing = (state: AppState) => state.isInitializing
export const selectIsProcessingPayment = (state: AppState) => state.isProcessingPayment
export const selectCurrentAmount = (state: AppState) => state.currentAmount
export const selectSupportUnreadCount = (state: AppState) => state.supportUnreadCount

/** Unread count on the More tab: every service's unread is summed here as it ships. */
export const selectMoreBadgeCount = (state: AppState) => selectSupportUnreadCount(state)
export const selectSupportUnreadTicketIds = (state: AppState) => state.supportUnreadTicketIds

// ===== Settings Selectors =====

export const selectSettings = (state: AppState) => state.settings
export const selectConfiguredMints = (state: AppState) => state.settings.mints
export const selectConfiguredRelays = (state: AppState) => state.settings.relays
export const selectLightningAddress = (state: AppState) => state.settings.lightningAddress
export const selectAutoLockEnabled = (state: AppState) => state.settings.autoLockEnabled
export const selectUsageStatsEnabled = (state: AppState) => state.settings.usageStats === true
export const selectSoundEnabled = (state: AppState) => state.settings.soundEnabled
export const selectExpertModeEnabled = (state: AppState) => state.settings.expertModeEnabled
export const selectManualMintSelection = (state: AppState) =>
  state.settings.manualMintSelectionEnabled
export const selectNostrPubkey = (state: AppState) => state.nostrPubkey
export const selectP2pkPubkey = (state: AppState) => state.p2pkPubkey

// ===== Compound Selectors =====

/**
 * Is the app ready for use (unlocked, initialized, online)
 */
export const selectIsReady = (state: AppState) =>
  !state.isLocked && !state.isInitializing && state.networkState === 'ONLINE'

/**
 * Can perform online operations
 */
export const selectCanPerformOnlineOps = (state: AppState) =>
  state.networkState === 'ONLINE' && !state.isLocked

/**
 * Get total pending notification count (for badges)
 */
export const selectPendingCount = (state: AppState) =>
  state.pendingRetries + state.failedIncomingsCount + waitingReviewCount(state)
