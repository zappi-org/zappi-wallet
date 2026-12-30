---
"kkachi": minor
---

Take push triggers on the server: a gift wrap (rumor kind 14472) addressed to the server's own Nostr key carries a friend's sealed push target and optional sealed text; the server opens the target, checks it points at a real push service, and sends a `{v:3,c}` Web Push. Off until `SERVER_SECRET_KEY` is set. The `kkachi/trigger` export builds and reads triggers.
