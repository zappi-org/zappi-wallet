---
"zappi-wallet": patch
---

Internal: the incoming gift-wrap subscription now lives in the composition layer behind a message router, so new message kinds can be added without widening the ecash watcher. No behavior change.
