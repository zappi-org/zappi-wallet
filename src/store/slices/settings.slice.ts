import type { StateCreator } from 'zustand'
import type { WalletSettings } from '@/core/types'
import { DEFAULT_MINTS, DEFAULT_RELAYS } from '@/core/constants'

/**
 * Settings slice state
 */
export interface SettingsSliceState {
  // Settings
  settings: WalletSettings
  isLoadingSettings: boolean

  // Derived keys (not persisted, computed from mnemonic)
  nostrPubkey: string | null
  nostrPrivkey: string | null // Memory-only, cleared on app close
  p2pkPubkey: string | null

  // Actions
  setSettings: (settings: WalletSettings) => void
  updateSettings: (partial: Partial<WalletSettings>) => void
  setLoadingSettings: (loading: boolean) => void
  setNostrPubkey: (pubkey: string | null) => void
  setNostrPrivkey: (privkey: string | null) => void
  setNostrKeyPair: (pubkey: string, privkey: string) => void
  setP2pkPubkey: (pubkey: string | null) => void
  /** Slice-local reset called by resetAll (fixes the same-name 'reset' collision where only the last spread survived) */
  resetSettings: () => void
}

/**
 * Default settings
 */
const defaultSettings: WalletSettings = {
  mints: [...DEFAULT_MINTS],
  relays: [...DEFAULT_RELAYS],
  autoLockEnabled: true,
  soundEnabled: true,
  expertModeEnabled: false,
  manualMintSelectionEnabled: false,
  balanceHidden: false,
  fiatCurrency: 'USD',
  showFiatConversion: true,
  senderPrivacyMode: false,
  pushNotificationsEnabled: false,
  pushShowContent: false,
  swapPushMode: 'off',
  hideNotificationInForeground: true,
}

/**
 * Initial settings state
 */
const initialState = {
  settings: defaultSettings,
  isLoadingSettings: false,
  nostrPubkey: null as string | null,
  nostrPrivkey: null as string | null, // Memory-only, not persisted
  p2pkPubkey: null as string | null,
}

/**
 * Settings slice creator
 */
export const createSettingsSlice: StateCreator<SettingsSliceState> = (set) => ({
  ...initialState,

  setSettings: (settings) => set({ settings }),

  updateSettings: (partial) =>
    set((state) => ({
      settings: { ...state.settings, ...partial },
    })),

  setLoadingSettings: (isLoadingSettings) => set({ isLoadingSettings }),

  setNostrPubkey: (nostrPubkey) => set({ nostrPubkey }),

  setNostrPrivkey: (nostrPrivkey) => set({ nostrPrivkey }),

  setNostrKeyPair: (nostrPubkey, nostrPrivkey) => set({ nostrPubkey, nostrPrivkey }),

  setP2pkPubkey: (p2pkPubkey) => set({ p2pkPubkey }),

  resetSettings: () => set(initialState),
})
