# kkachi (까치)

Blind Web Push server for Nostr gift-wrap (kind:1059): wakes a client when a
gift-wrap for its inbox appears, even if the PWA is frozen or killed.

- **Blind** — stores only an opaque, rotating `inboxPub`; no npub, no content, no IP logs.
- **Hostile relays** — batched NIP-01 `#p` watch polls (100 rotating inboxPub per REQ; the watch list is visible to relays, epoch keys mitigate); verify + dedup + `max_p_tags` + rate limits.
- **Content-less push** — always `{"v":1}`.
- **NIP-98 auth** — signer == filter `#p` == record key.
- **Non-authoritative** — a missed push loses nothing; the client catches up on open.

```
packages/push-client/   kkachi  — wire contract, inbox-key derivation, registration SDK
server/                 kkachi-server       — HTTP API + batched-#p watch poller + web-push
```

## Requirements

- [Bun](https://bun.sh) 1.3+
- Docker (optional, for containerized deploy and integration tests)

## Quick start (dev)

```bash
bun install
cp .env.example .env

# generate VAPID keys (run in server/ where web-push is installed)
cd server && bun -e "console.log(JSON.stringify(require('web-push').generateVAPIDKeys()))"
# put the two keys into .env as VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
cd ..

bun run server            # http://localhost:8787  (Bun auto-loads .env)
```

Default persistence is in-memory. Set `DATABASE_URL` to `sqlite:./kkachi.db` or a
`postgres://...` URL to persist subscriptions and seen-event dedup.

All configuration lives in `.env` — see [`.env.example`](./.env.example) for the
full list (port, `PUBLIC_URL`, relays, polling window, rate limits, DB, VAPID).
`ALLOWED_KINDS` (default `1059`) is the mandatory event-kind whitelist
subscribers may register — see `GET /push/kinds`.

## API

All authenticated routes use NIP-98 signed by the inbox key (signer = filter `#p`).

| Method | Path | Body / notes |
| ------ | ---- | ------------ |
| GET | `/push/subscription` | The signer's subscription (404 if none). |
| PUT | `/push/subscription` | `{ filter, push, relays?, message? }`. Registers or replaces. |
| DELETE | `/push/subscription` | 204. Also deletes the signer's watches. |
| GET | `/push/watches` | The signer's chain watches: `{ watches: [{ kind, target, expiresAt, stage? }] }`. |
| PUT | `/push/watches/{kind}/{target}` | `{ expiresAt, messages }`. 201 new, 200 updated (idempotent). 409 without a subscription or past the per-inbox limit. |
| GET | `/push/watches/{kind}/{target}` | One watch, 404 if none. |
| DELETE | `/push/watches/{kind}/{target}` | 204, idempotent. |
| GET | `/push/kinds` | Whitelisted kinds a client may register (`{ kinds }`). No auth. |
| GET | `/healthz` | `{ ok, v, records, watches }`. No auth. |

`POST /push/subscribe` and `POST /push/unsubscribe` remain as aliases of the PUT/DELETE above.

### Chain watches

A watch asks the server to push when something shows up on chain, even if the app is closed.

- `kind: "funding"`, `target` = script hash (64 hex). Pushes `messages.pending` when a transaction paying it first appears in the mempool and `messages.confirmed` at one confirmation.
- `kind: "payout"`, `target` = txid (64 hex). Pushes `messages.confirmed` at one confirmation.
- Each stage is pushed once, never backwards; `confirmed` ends the watch. `expiresAt` (unix seconds, at most 7 days ahead) removes a watch that never completes.
- `messages` are opaque to the server, like the subscription `message`: it forwards the string and never interprets it.
- The server asks an Esplora-compatible API (`CHAIN_API_URL`, default `https://mempool.space/api`) about each target, so that API and this server both see the script hashes and txids being watched. Point `CHAIN_API_URL` at your own node to keep them private. Watch only what you accept the operator seeing: a txid or script hash on public chain data reveals its amounts and outputs.

Settings: `CHAIN_API_URL`, `CHAIN_TIMEOUT_MS` (10000), `WATCH_POLL_BASE_MS` (30000), `WATCH_POLL_SPREAD_MS` (10000), `MAX_WATCHES_PER_INBOX` (10).

## SDK usage

```ts
import { createInboxSigner, subscribe, unsubscribe } from 'kkachi/register'
import { deriveInboxPub, deriveLabelSalt, labelToken } from 'kkachi/inbox-key'
import { resolveLabel } from 'kkachi/protocol'
import type { PushMaterial } from 'kkachi/protocol'

const epoch = '2026-09' // rotate monthly
const signer = await createInboxSigner(walletSeed, epoch) // secretKey stays on device
// hand signer.inboxPub to senders (they put it in the gift-wrap `#p`)

const push = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })).toJSON() as PushMaterial
await subscribe('https://push.example', signer, push, { relays: ['wss://inbox.example'] })

// Subscribe to additional event kinds (must be in the server's ALLOWED_KINDS).
await subscribe('https://push.example', signer, push, { kinds: [1059, 1, 7] })

// Register a client-chosen push message (opaque to the server): plaintext…
await subscribe('https://push.example', signer, push, { message: '입출금' })
// …or an obfuscated token (B scheme): seed-derived salt, same token on every
// device sharing the seed — receiver resolves by recomputation, no map sync
const token = await labelToken(walletSeed, '입출금')
await subscribe('https://push.example', signer, push, { message: token })
// receiver side: resolveLabel(await deriveLabelSalt(seed), token, ['입출금', …])
```

`subscribe`/`unsubscribe` retry network failures with per-attempt timeout and
re-sign NIP-98 each attempt. The registered `message` is forwarded verbatim in
the push payload (`{ v: 2, m }`); obfuscation is the client's choice — the
server never interprets it. Receiving/decrypting is the client's job, not the SDK's.

## Deployment (Docker + Postgres)

```bash
cp .env.example .env
# set VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (required)
# optionally set PUBLIC_URL=https://push.example.com behind a proxy/domain
docker compose up -d --build
```

This starts `postgres` + `server` (Postgres-backed). In-memory/SQLite are also
supported via `DATABASE_URL`. Put a TLS reverse proxy in front and set
`PUBLIC_URL` so NIP-98 `u` matches the public origin.

## Testing

```bash
bun run typecheck        # tsc --noEmit
bun test                 # unit tests (server + SDK); relay/postgres tests skip
bun run core:selfcheck   # framework-free pure-core asserts

bun run test:relay       # spins up `npx fonstr`, publishes kind:1059, asserts push
bun run test:postgres    # Postgres Store contract against a throwaway container
bun run test:docker      # docker compose up (postgres+server) + SDK end-to-end smoke
```

## PWA demo (local browser push)

A minimal browser app is in `examples/pwa/`. It derives an epoch inbox key,
subscribes to Web Push, and registers with the server via the SDK.

```bash
# terminal 1: server, allowing the demo origin
CORS_ORIGIN=http://localhost:5173 bun run server

# terminal 2: bundle + serve the demo
bun run pwa               # http://localhost:5173

# optional, to see pushes actually land: run a relay too
npx fonstr 4444           # and set RELAYS=ws://localhost:4444/relay in .env
```

Open http://localhost:5173 → "Enable notifications" → then **"Send test event
to me"** publishes a kind:1059 gift-wrap to this device's inbox, the poller
matches it, and a notification should appear. `localhost` is a secure context,
so Web Push works without TLS. The demo is a TypeScript workspace package
(`examples/pwa`) but is excluded from `tsc`.

**Setting the relay.** The publish relay defaults to the first `RELAYS` entry
(or `PWA_RELAY`), and can be changed at runtime in the page's **Relay** field
(persisted in `localStorage`). The server must watch the same relay:
- public `wss://` relay → the page passes it to `subscribe`, so the server polls
  it per-subscriber (click "Enable notifications" after changing);
- local/private relay → it must be in the server's `RELAYS` env (the SSRF guard
  rejects private relays from the client).

```bash
# fast polling so you don't wait 60s (relay URL comes from RELAYS)
POLL_BASE_MS=5000 RELAYS=ws://localhost:4444/relay CORS_ORIGIN=http://localhost:5173 bun run server
npx fonstr 4444
bun run pwa
```

Prefer the CLI? `bun run examples/pwa/send.ts <inboxPub>` does the same publish.

## License

[MIT](./LICENSE)
