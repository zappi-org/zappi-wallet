---
"zappi-wallet": patch
---

feat(privacy): ask once whether to share anonymous usage statistics. A bottom sheet asks new users when they tap Create New Wallet, before the wallet is created, and existing users after unlock (Agree / Reject), and Settings > Privacy has a switch with a "what exactly is sent" sheet. Nothing is collected or sent yet; this only adds the choice (`usageStats`, unset until the user answers).
