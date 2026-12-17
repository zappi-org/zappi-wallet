# iOS standalone full-bleed viewport

## Problem

iOS only grants the full-screen coordinate space to a standalone web app when the document is at least screen-height tall. At cold start `dvh` under-reports the available space, which can lock the app into a reduced viewport. This was the source of the 2026-07 "dead band" bug.

## Strategy

The fix is split into three layers. Each layer is gated on the previous one, so legacy installs and other platforms stay on the default path.

### 1. Detection — `public/standalone-gate.js`

Sets `html.standalone` only when **all** of the following hold:

- The app is running as an installed iOS app (`navigator.standalone === true`).
- The webview actually has full-bleed geometry (`env(safe-area-inset-top) > 0`).

The geometry probe is required because installs made under the old default status-bar mode keep a shorter webview even after the code is updated. `env()` can read `0` for the first frames after a cold launch, so the probe retries briefly.

The script is loaded from an external file because the production CSP blocks inline scripts.

### 2. Shell — `src/index.css`

- Default shell (`html`, `body`, `#root`) uses `100dvh` so browser tabs track dynamic toolbars.
- When `html.standalone` is present, the shell switches to `100lvh`. `lvh` resolves to the full screen in standalone, preventing the cold-start dead band.
- Nothing inside a standalone screen should size from `dvh`/`svh`/`100%` chains; screens use `h-full` and fill the shell.

### 3. Layout patches

These compensate for iOS sizing fixed elements from an ICB that excludes the status bar.

- **`src/ui/navigation/stackflow.tsx`**: each activity keeps a resting `translate3d(0, 0, 0)` so it becomes the containing block for its fixed descendants. Their geometry then follows the lvh-sized activity box, not the mis-reported ICB.
- **`src/index.css`**:
  - `.standalone .fixed.inset-0`: anchor from `top: 0` and set `height: 100lvh` instead of `bottom: 0`, so full-cover backdrops dim to the physical bottom.
  - `.standalone .bottom-dock`: same rotation workaround for bottom-anchored chrome; the inner content sits at the flex end.
- **`src/ui/hooks/use-keyboard-inset.ts`**: full-bleed standalone reports phantom insets up to the status-bar height even with no keyboard. Real soft keyboards are 216px+, so `MIN_KEYBOARD_PX = 100` filters phantoms while knowingly sacrificing the ~55px hardware-keyboard accessory bar.
- **`src/ui/components/layout/TabToolbar/styles.ts`**: bottom nav padding uses `max(base, env(safe-area-inset-bottom) + gap)` so the dock floats above the home indicator on iOS and keeps base spacing on Android/desktop.

## When to revisit

- iOS changes ICB sizing for fixed elements.
- The hardware-keyboard accessory bar needs to be supported.
- Android gains a top safe-area inset that would make the lvh path applicable.

## Status bar blur (iOS 26+) — `default` status bar + status-bar fill

iOS 26/27 draws a frosted "scroll edge" band (~105pt, fading) over the status bar of Home Screen apps. With `apple-mobile-web-app-status-bar-style=black-translucent` it stays regardless of CSS. Source: https://github.com/rexdotsh/ios-pwa-top-blur (unofficial, device and Simulator reports; not verified by us on a device).

### Strategy

- `index.html` uses `apple-mobile-web-app-status-bar-style=default` (not `black-translucent`). `viewport-fit=cover` stays.
- `<div id="status-bar-fill" aria-hidden>` ships in the HTML as a sibling of `#root`. Under `html.ios-pwa` (set by `standalone-gate.js` whenever `navigator.standalone === true`) it is `position: fixed`, full width, `top: 0`, `z-index: 2147483647`, `height: max(12px, env(safe-area-inset-top))`, `background-color: var(--background)`. WebKit's top-colour-extension hit test (top centre, 4px down, box >10px, >= 90% width) then finds an opaque fixed element and paints a solid status bar in the page colour instead of the blur.
- The element paints nothing (`background-clip: text`, no text) and has `pointer-events: none`, so it never covers or blocks content. WebKit's first hit-test pass ignores `pointer-events`. It is `display: none` outside installed iOS, so desktop, Android and iOS Safari tabs are unaffected.
- It sits above everything (also above scrims and toasts, which would otherwise be a narrow fixed element at top centre and break the rule). Consequence: the status bar stays the page colour (`#F8F9FC`) and is not dimmed by modal scrims. The app has no dark theme, so `theme-color` stays `#F8F9FC`.

### Layout consequences

Without `black-translucent` the webview starts **below** the status bar, `env(safe-area-inset-top)` is 0, so `standalone-gate.js` never adds `html.standalone`. Fresh installs therefore take the default path: `100dvh` shell, no `.standalone` lvh patches, `pt-safe` = 0, keyboard-inset phantom-inset filter irrelevant. The lvh patches and `.standalone` code are kept for older installs that still carry `black-translucent` (inset > 0); for those the fill is simply `env(safe-area-inset-top)` tall and the blur remains.

### Reinstall requirement

The status-bar tag is captured when the icon is added. Users must delete the Home Screen icon and add it again. Deleting may remove local storage/sign-in/notification permission: make sure the wallet seed is backed up first (not verified how iOS treats it).

### Known limits / unverified

- Not verified on a device by us; depends on WebKit heuristics that may change. An invisible (`background-clip: text`) candidate worked in third-party reports (iOS 26/27) but a regression to a painted bar would be the fallback (then it must be opaque and would cover the top 12px).
- Status bar is not dimmed under scrims.
- A live colour-scheme switch may not update the status bar (no dark theme today).
- `100dvh` vs `100lvh`: the cold-start dead band in the original bug was seen with `dvh`; confirm on the reinstalled app.
- Narrow fixed elements need z-index below the fill (they are).
