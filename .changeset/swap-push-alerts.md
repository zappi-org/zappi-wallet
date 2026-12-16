---
"zappi-wallet": minor
---

Optional push alerts for on-chain swaps while the app is closed, in three levels: off (default), reminders only (the server learns only when to notify), and progress alerts (also funding and payout confirmation, which lets the notification server look up that swap's chain data). Each watch is registered under its own throwaway key, not the wallet's npub.
