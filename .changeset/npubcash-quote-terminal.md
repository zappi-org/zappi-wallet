---
"zappi-wallet": patch
---

fix(npubcash): a Lightning-address deposit the mint rejects for good (token or proof spent or invalid, quote gone or expired) is no longer retried forever. The pending row is removed, the cursor moves on, and a failed transfer is reported so the wallet can tell the user. Unrecognised mint errors are still retried.
