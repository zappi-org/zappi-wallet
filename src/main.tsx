import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './i18n' // Initialize i18n
import './registerSW' // PWA service worker registration & auto-update
import App from './App.tsx'
import { PWAInstallGuard } from './ui/components/PWAInstallGuard'
import { ErrorBoundary } from './ui/components/ErrorBoundary'
import { installKeyboardScrollGuard } from './ui/lib/keyboard-scroll-guard'
import { installChunkReloadHandler } from './pwa/chunk-reload'

installKeyboardScrollGuard()
installChunkReloadHandler()

// Check storage availability (localStorage + IndexedDB)
function checkStorageAvailability(): boolean {
  try {
    // Check localStorage
    localStorage.setItem('__storage_test__', 'test');
    localStorage.removeItem('__storage_test__');

    // Check IndexedDB
    if (!window.indexedDB) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

// Render storage blocked screen
function renderStorageBlocked() {
  const root = document.getElementById('root')!;
  root.innerHTML = `
    <div style="min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 24px; text-align: center; background: #F8F9FC; color: #1D1D1F; font-family: 'Pretendard', system-ui, sans-serif;">
      <div style="font-size: 48px; margin-bottom: 16px;">⚠️</div>
      <h1 style="font-size: 24px; font-weight: bold; margin-bottom: 8px;">Storage Unavailable</h1>
      <p style="color: #6F7076; max-width: 320px; line-height: 1.5;">
        This app cannot access local storage.<br/>
        Please enable cookies/storage in your browser settings.
      </p>
      <p style="color: #A0A3AD; font-size: 14px; margin-top: 16px;">
        Usage may be limited in incognito/private mode.
      </p>
    </div>
  `;
}

if (!checkStorageAvailability()) {
  renderStorageBlocked();
} else if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('preview') === 'swap-out') {
  // Dev-only payout UI previews (fake provider, no wallet). The DEV guard lets production builds drop them.
  void import('./dev/swap-out-preview').then(({ mountSwapOutPreview }) =>
    mountSwapOutPreview(document.getElementById('root')!),
  )
} else if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('preview') === 'swap-states') {
  void import('./dev/swap-states-preview').then(({ mountSwapStatesPreview }) =>
    mountSwapStatesPreview(document.getElementById('root')!),
  )
} else if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('preview') === 'swap-fees') {
  void import('./dev/swap-fee-preview').then(({ mountSwapFeePreview }) =>
    mountSwapFeePreview(document.getElementById('root')!),
  )
} else if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('preview') === 'more-entry') {
  void import('./dev/more-entry-preview').then(({ mountMoreEntryPreview }) =>
    mountMoreEntryPreview(document.getElementById('root')!),
  )
} else if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('preview') === 'more-screen') {
  void import('./dev/more-screen-preview').then(({ mountMoreScreenPreview }) =>
    mountMoreScreenPreview(document.getElementById('root')!),
  )
} else if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('preview') === 'home-banner') {
  void import('./dev/home-banner-preview').then(({ mountHomeBannerPreview }) =>
    mountHomeBannerPreview(document.getElementById('root')!),
  )
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <PWAInstallGuard>
          <App />
        </PWAInstallGuard>
      </ErrorBoundary>
    </StrictMode>,
  )
}
