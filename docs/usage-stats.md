# Usage statistics (opt-in)

Zappi can optionally share anonymous statistics about where flows fail. It is off
until the user chooses. **This PR ships only the consent UI and the setting. No
events are collected and nothing is sent.**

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

## Planned event model (later PRs)

One summary event per flow attempt:

- `flow`, `reachedStep`, `outcome` (`ok` | `fail` | `abandon`)
- `errorCode` from the closed `ErrorCode` list (never free text)
- `appVersion`, `channel`, `platform`, `standalone`, `day` (date only, no time of day)
- coarse `duration` bucket (for example <3s, 3-10s, 10-30s, >30s)

No amount information of any kind is collected.

The onboarding funnel is limited to the steps reached (welcome, mnemonic, pin,
pin-confirm, recovering) and the outcome. Nothing PIN-specific beyond reaching or
leaving a step.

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
