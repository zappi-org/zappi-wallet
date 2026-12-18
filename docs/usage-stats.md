# Usage statistics (opt-in)

Zappi can optionally share anonymous statistics about where flows fail. It is off
until the user chooses. **Nightly, staging and production builds enable collection** (see Collector).

## Setting

`WalletSettings.usageStats?: boolean`

| Value | Meaning |
|-------|---------|
| `undefined` | Never asked. Never defaulted to true or false. |
| `true` | Opted in. |
| `false` | Declined. |

Only `usageStats === true` enables collection (`useUsageStatsEnabled()`). No Dexie
schema change: settings are stored as one unindexed record.

## Where the choice is made

One shared `UsageStatsSheet` (bottom sheet) with a short main view (title, one
sentence, a "What exactly is sent?" link, two buttons, a footnote) and a detail
view with the full sent / never-sent lists inside the same sheet.

- Onboarding: the welcome screen shows no sheet. Tapping "Create New Wallet" opens
  the sheet while `usageStats` is undefined, before any wallet exists, so the
  onboarding steps can be recorded with consent. After the choice the Create tap
  resumes on its own (no second tap). The choice is saved to the settings store
  immediately and is not asked again, including when the user goes back to welcome
  or after the wallet-creation reload (which re-reads the saved value). A failed save
  is logged, the flow continues, and the value stays `undefined`. Creating a new
  wallet is the only onboarding entry point (restoring a seed lives in Settings).
- Existing users (upgrading without onboarding): the same sheet once after unlock
  while `usageStats === undefined` and settings are loaded.
- In both, the sheet is not dismissible: no drag, no overlay close, Escape inert,
  no close button. Only "Agree" / "Reject" end it; nothing is persisted otherwise.
- Settings > Privacy: a switch plus a link that opens the sheet in `info` mode
  (detail only, normal close).

The two choice buttons are equal in size and weight, with no preselection.

## Collector (implemented, inert)

`VITE_USAGE_STATS_ENDPOINT` (`/api/stats`) is set in the nightly, staging and production
deploy workflows. Each channel posts to its own Pages project and Analytics Engine dataset.
A build without it (local dev, other deploys) is completely inert: no listeners, no-op API,
and users are never asked.

### Enable conditions

Collection runs only when BOTH hold:

1. `settings.usageStats === true` (checked on every call; flipping it off at
   runtime drops the queue and any open flows immediately).
2. The build has a non-empty `VITE_USAGE_STATS_ENDPOINT` (same-origin path, for
   example `/api/stats`). Empty or unset: no listeners are registered and the API
   is a no-op.

### Behaviour

- In memory only: no localStorage, IndexedDB or any other persistence, no retries.
- One summary per flow attempt. Starting a flow that is already open ends the old
  attempt as `abandon`.
- When the page becomes hidden, only already-finished events (`ok`, `fail`, `abandon`)
  are sent (one batch, then the queue is cleared). Open flows stay open, so a user who briefly leaves
  (for example to copy an address) and returns still finishes the flow normally.
- On `pagehide` (the page is really going away) open flows that reached at least one
  step are emitted as `abandon` and sent too. `sendBeacon` at that moment is best
  effort. A failed send is discarded.
- A flow that fails with a security error code produces no event at all.
- Invalid values drop the whole event; nothing is coerced.
- Limits: 20 events and 4KB per batch (oldest dropped first).
- The duration comes from a monotonic clock and is only ever kept as a bucket.

### Wire format

`POST <endpoint>`, `Content-Type: text/plain`, sent with `navigator.sendBeacon`
(fallback: `fetch` with `keepalive`).

```json
{"v":1,"events":[{"flow":"send","step":"confirm","outcome":"fail","errorCode":"MINT_CONNECTION","duration":"10-30s"}],"app":{"version":"1.2.3","channel":"production","platform":"ios","standalone":true,"build":"a1b2c3d"}}
```

`app` appears once per batch. There is no day field (the server adds the UTC date)
and no user, session or device identifier.

### Allowlists

All of them live in one module, `src/core/constants/usage-stats-allowlist.ts`, which
the server mirrors.

| Field | Values |
|-------|--------|
| `flow` | `onboarding`, `send`, `receive`, `swap_out`, `add_mint` |
| `step` onboarding | `welcome`, `mnemonic`, `pin`, `pin-confirm`, `recovering` |
| `step` send | `destination`, `amount`, `confirm`, `sending`, `complete`, `created` |
| `step` receive | `redeem`, `amount`, `request`, `received`, `redeem-confirm-trusted`, `redeem-confirm-untrusted` |
| `step` swap_out | `provider`, `amount`, `confirm`, `progress` |
| `step` add_mint | `validating`, `adding`, `restoring` |
| `outcome` | `ok`, `fail`, `abandon` |
| `errorCode` | any `ErrorCode` except the security codes below; only with `fail` |
| `duration` | `<3s` (under 3000 ms), `3-10s`, `10-30s`, `>30s` (30000 ms and up) |
| `channel` | `production` (the `main` build), `staging`, `nightly`, `dev` (dev server) |
| `platform` | `ios`, `android`, `desktop`, `other` |
| `standalone` | boolean (installed PWA) |
| `build` | optional, first 7 hex chars of the git commit the app was built from (`GITHUB_SHA`, else `git rev-parse --short=7 HEAD`); omitted for builds without git information. All channels send it. |

The onboarding consent sheet (`usage-stats` step) is never recorded: flow hooks must not
call `setStep` for it (an unknown step would drop the whole attempt).

The event type has no field for amounts, addresses, mint URLs, invoices, keys, error
text or balances; a unit test asserts the serialized keys are exactly the allowed set.

## Flow hooks

UI code never builds an event: it calls `useUsageFlow(flow)` (`src/ui/hooks/use-usage-flow.ts`),
which reads the collector from the registry (a no-op without a provider or collector) and
accepts only a step name, an outcome and, for failures, a typed domain error.

| Flow | Where |
|------|-------|
| `onboarding` | `OnboardingScreen`: steps follow the screen step (the consent sheet is not a step); `ok` when wallet creation succeeds (then the page reloads and the pagehide flush sends it); `fail` when it does not. Consent comes first, see below. |
| `send` | `SendFlow`: steps follow `state.step`; `ok` on `complete` (settled or in transit) or `created` (bearer token). `fail` at send, swap and token creation. MainApp / swap handlers report the typed code of a swallowed error with `reportUsageFailure`. |
| `receive` | `ReceiveFlow`: steps follow `state.step`; `ok` on `received`; `fail` at request creation and redeem. |
| `swap_out` | `SwapOutFlow`: steps follow the flow step; `ok` once the payout started (`progress`); `fail` at offers, quote and start. |
| `add_mint` | `AddMintScreen`: steps are set where progress changes; `ok` after adding; `fail` on any error. Nothing is recorded if the user never presses add. |

Failures: the code is the `code` of a typed domain error (`BaseError`, a `Result`'s
`error`), never parsed from a message. When only free text or a boolean/null result is
available the flow fails without a code. After a failure the next step or `resume()`
(for example a retry) opens a new attempt. The unlock / PIN-entry path has no hooks.

### Onboarding and the shared collector

Onboarding is recorded, but only after the user taps Agree on the welcome screen:

- `App` renders `OnboardingScreen` before bootstrap, so there is no `ServiceProvider`.
  `composition/usage-stats.ts` therefore exposes `getUsageStats()`, a lazy module
  singleton. Both `App` (passed to the screen as a `UsageStatsUseCase` prop) and
  `bootstrap` (the registry's `usageStats`) use that one instance: lifecycle listeners are
  registered once, and bootstrap never replaces or tears it down. Without
  `VITE_USAGE_STATS_ENDPOINT` it is the no-op.
- The flow starts on the welcome screen while consent is still unanswered. `useUsageFlow`
  takes `{ collector, enabled }`: while `enabled` is false (store `settings.usageStats`
  is not true) nothing is forwarded or buffered. When it turns true the hook opens the
  attempt and records only the CURRENT step, then continues normally. Reject or no answer
  records nothing. Earlier steps are never replayed.
- A late effect reporting the step an attempt already finished at is ignored, so a fast
  result cannot reopen a finished attempt; a retry calls `resume()`.

### Abandon

A flow screen (Send, Receive, SwapOut, AddMint, Onboarding) that unmounts while its
attempt is still open (no `ok` / `fail`) closes it as `abandon` at that moment, with the
step it was on. The `duration` bucket of an abandon is therefore the real time spent in the
flow, not the time until the app closed. The cleanup is deferred by one timer tick and
cancelled when the same component instance mounts again, so React StrictMode's
mount/cleanup/mount in dev produces no abandon. Navigation: Stackflow unmounts an
activity when it is popped or replaced (after its ~220 ms exit transition, which is
included in the duration); an activity merely covered by another stays mounted and open.
An abandon is a finished event, so it is sent on `visibilitychange: hidden` like `ok` and
`fail`. A flow reopened later is a new attempt. `pagehide` stays as the backstop for
attempts still open when the page goes away (and starting a flow that is already open
abandons the old attempt). Platforms that never fire `pagehide` (an iOS PWA swiped away)
no longer lose in-app abandons.

## Never sent

Amounts, mint addresses, keys, recovery phrase, addresses, invoices, balances,
history, error message text, whether the wallet is unlocked, PIN attempts. The
server does not store the IP address.

## Security error codes

Security-related codes are never collected. The collector maps them to no event:
`UNLOCK_FAILED`, `INVALID_PASSWORD`, `INVALID_MNEMONIC`, `NO_WALLET`,
`CREATE_WALLET_FAILED`, `CHANGE_PASSWORD_FAILED`, `GET_MNEMONIC_FAILED`,
`VERIFY_FAILED`, `ENCRYPTION_FAILED`, `DECRYPTION_FAILED`. There is no unlock
event, and unlock or PIN attempts (success or failure) are not statistics.
