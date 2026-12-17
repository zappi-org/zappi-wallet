---
"zappi-wallet": patch
---

Fix QR scanning (camera and photo upload) in deployed builds: the Content-Security-Policy now allows WebAssembly compilation (`'wasm-unsafe-eval'`), which the QR decoder needs.
