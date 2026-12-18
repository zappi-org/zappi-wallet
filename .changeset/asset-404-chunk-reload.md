---
"zappi-wallet": patch
---

fix(deploy): missing `/assets/*` files on Cloudflare Pages now answer 404 (assets/404.html) instead of the SPA index.html cached as immutable, and a failed dynamic import reloads the app once
