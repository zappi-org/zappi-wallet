# Usage statistics (opt-in)

Zappi can optionally share anonymous statistics about where flows fail. It is off
until the user chooses. Nothing is sent in any shipped build yet (see Collector).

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

**No server exists yet, and `VITE_USAGE_STATS_ENDPOINT` is unset in every deploy
workflow.** The collector is therefore completely inert in all shipped builds.
No flow code calls it yet; that is a later change.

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
- When the page becomes hidden, only already-finished events are sent (one batch,
  then the queue is cleared). Open flows stay open, so a user who briefly leaves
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
{"v":1,"events":[{"flow":"send","step":"confirm","outcome":"fail","errorCode":"MINT_CONNECTION","duration":"10-30s"}],"app":{"version":"1.2.3","channel":"production","platform":"ios","standalone":true}}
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

The onboarding consent sheet (`usage-stats` step) is never recorded: flow hooks must not
call `setStep` for it (an unknown step would drop the whole attempt).

The event type has no field for amounts, addresses, mint URLs, invoices, keys, error
text or balances; a unit test asserts the serialized keys are exactly the allowed set.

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
