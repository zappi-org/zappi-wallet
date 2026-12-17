---
"zappi-wallet": patch
---

feat(pwa): confirm before applying an update that is flagged risky. Each build publishes `/release-info.json` (from `release-flags.json`); when the waiting build is risky, the update toast and the Settings button open a dialog with a recovery-phrase backup shortcut and an "I have backed up" confirmation before the update is applied. It only takes effect for clients that already include this change, and it cannot stop the automatic activation when the app is closed and reopened
