---
"zappi-wallet": patch
---

feat(privacy): add an opt-in usage statistics collector (in-memory, no ids, closed allowlists, flushed once when the page hides). It does nothing unless the user opted in and the build sets `VITE_USAGE_STATS_ENDPOINT`, which no deploy does yet
