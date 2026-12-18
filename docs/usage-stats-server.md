# Usage statistics: collection endpoint

Server half of the opt-in usage statistics (client model: `docs/usage-stats.md`).
This change ships only the endpoint. No app code sends to it yet.

## Contract

`POST /api/stats`, `Content-Type: text/plain`, body at most 4096 bytes:

```json
{"v":1,"events":[{"flow":"send","step":"confirm","outcome":"fail","errorCode":"TIMEOUT","duration":"<3s"}],
 "app":{"version":"1.2.3","channel":"nightly","platform":"ios","standalone":true,"build":"a1b2c3d"}}
```

| Status | When |
|--------|------|
| 204 | Accepted (even if every event was dropped, or the dataset binding is absent). |
| 400 | Not JSON, `v` is not 1, `events` is not an array or has more than 20 items, or `app` is invalid. |
| 405 | Any method other than POST (`Allow: POST`). No OPTIONS handling: same-origin only. |
| 413 | Body over 4096 bytes (declared `content-length` or actual bytes). |

Responses have no body. The input is never echoed.

Allowlists are closed. An unknown or inconsistent event is dropped on its own; an
invalid `app` rejects the whole request.

| flow | allowed steps (a step must belong to its flow; mirrors `USAGE_FLOW_STEPS`) |
|------|-----------------------------------------------|
| onboarding | welcome, mnemonic, pin, pin-confirm, recovering |
| send | destination, amount, confirm, sending, complete, created |
| receive | redeem, amount, request, received, redeem-confirm-trusted, redeem-confirm-untrusted |
| swap_out | provider, amount, confirm, progress |
| add_mint | validating, adding, restoring |

- `outcome`: ok, fail, abandon. `duration`: `<3s`, `3-10s`, `10-30s`, `>30s`.
- `errorCode`: optional, only with `outcome: "fail"`, and only a member of the
  `ErrorCode` union minus the 10 security codes (UNLOCK_FAILED, INVALID_PASSWORD,
  INVALID_MNEMONIC, NO_WALLET, CREATE_WALLET_FAILED, CHANGE_PASSWORD_FAILED,
  GET_MNEMONIC_FAILED, VERIFY_FAILED, ENCRYPTION_FAILED, DECRYPTION_FAILED). Events
  carrying a security code are dropped.
- `app`: `version` matches `^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$` (max 32 chars), `channel`
  in production|staging|nightly|dev, `platform` in ios|android|desktop|other,
  `standalone` boolean, `build` optional and, when present, exactly 7 lowercase hex
  characters (`^[0-9a-f]{7}$`, shared with the client in the allowlist module); any
  other `build` value rejects the request with 400.

The client sends no date. The server adds `day`, the UTC date of receipt.

Privacy: no body, IP or header is logged, and no `cf-*` header is read. The function
has no `console` calls. (Cloudflare itself may keep platform request logs for the
account; that is outside this code.)

## Code layout

- `functions/api/stats.ts`: Pages Function entry (route `/api/stats`).
- `server/usage-stats/`: handler and server-only rules (body size, event cap, version
  regex, row mapping). It lives outside `functions/` on purpose: the Cloudflare docs do
  not say whether underscore-prefixed directories are excluded from routing, so nothing
  but the entry is under `functions/`. Wrangler bundles the relative imports.
- **Single source of truth:** the flow/step, outcome, duration, channel and platform
  lists, the security error codes, the ErrorCode runtime list and the per-event rules
  (`validateUsageEvent`) all come from `src/core/constants/usage-stats-allowlist.ts`,
  which the server imports. That module only has a type import of `ErrorCode`, so it
  bundles cleanly. Add a step or error code there and the client and server change
  together; do not copy lists into `server/`.
- A drift test (`src/__tests__/unit/server/usage-stats.test.ts`) checks the server
  accepts and rejects exactly what the client's `validateUsageEvent` does, over the full
  flow x step cross-product and every ErrorCode (security codes included), outcome and
  duration. It fails if someone re-duplicates a list on either side.

## Analytics Engine rows

One row per valid event. `index1` = flow, `double1` = 1, and:

| blob | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
|------|---|---|---|---|---|---|---|---|---|----|----|
| value | flow | step | outcome | errorCode ("" if none) | duration | version | channel | platform | standalone "1"/"0" | day | build ("" if none) |

Binding name: `USAGE_STATS`. If it is missing (local dev, tests) requests are
validated and answered 204 without writing.

## Datasets and bindings per project

| Pages project | Workflow | Dataset |
|---------------|----------|---------|
| `zappi-wallet` | deploy-production.yml | `zappi_usage_production` |
| `zappi-wallet-staging` | deploy-staging.yml | `zappi_usage_staging` |
| `zappi-wallet-nightly` | deploy-nightly.yml | `zappi_usage_nightly` |

What the Cloudflare docs say: a Pages binding is declared either in the dashboard
(project, Settings, Bindings, Add, Analytics engine, variable name plus dataset,
then redeploy) or in the Wrangler configuration file via
`[[analytics_engine_datasets]]` with `binding` and `dataset`. The dataset is created
on first write. Pages configs support only the `production` and `preview` environments,
so separate datasets per channel come from separate projects, which is what Zappi has.

What we verified with wrangler 4.175.0: `wrangler pages ... --config <path>` is rejected
("Pages does not support custom paths for the Wrangler configuration file"). Per
environment config files therefore live in `deploy/cloudflare/wrangler.<env>.toml`,
and each deploy workflow copies its own to `./wrangler.toml` (git-ignored) right
before `wrangler pages deploy`. The deploy picks the production or preview section by
comparing `--branch` with the project's production branch; each file also binds
`USAGE_STATS` to `zappi_usage_preview` under `[env.preview]` so a stray preview deploy
cannot write into a real dataset. If staging's production branch is not `main` (the
workflow deploys with `--branch main`), its data would land in `zappi_usage_preview`.
Check the project's production branch (see Verification).

Caveat: when a deploy uses a wrangler config with `pages_build_output_dir`, the file
becomes the source of truth for that project's bindings and variables and the
dashboard shows them read-only. Before the first deploy, open each project's
Settings and Bindings/Variables, and copy any existing dashboard-defined bindings or
variables into the toml, or they will be dropped.

## One-time Cloudflare setup (manual, maintainer)

1. Analytics Engine must be available to the account (it is part of Workers; the
   pricing page lists Workers Free at 100,000 data points written per day and
   10,000 read queries per day, Workers Paid at 10 million per month and
   1 million read queries; Cloudflare notes it is not currently billing for it).
   If the dashboard asks, open Workers & Pages, Analytics Engine, and enable it.
2. The existing `CLOUDFLARE_API_TOKEN` used by the deploy workflows must be allowed to
   deploy Pages with bindings (Account, Cloudflare Pages: Edit). No extra scope is
   documented for writing via a binding. Not verified against a live account.
3. Create a separate read-only API token for queries with the `Account Analytics: Read`
   permission (docs: "Account Analytics Read"). Keep it out of CI and the repo.
4. Add a WAF rate limiting rule (Security, WAF, Rate limiting rules) for each zone
   serving a Pages domain: expression `http.request.uri.path eq "/api/stats" and
   http.request.method eq "POST"`, for example 30 requests per minute per IP, action
   Block for 10 minutes. The endpoint is unauthenticated, so this is the only brake on
   abuse (the 20 events and 4096 bytes per request caps bound each request).
5. Confirm each project's production branch: zappi-wallet `production`,
   zappi-wallet-nightly `nightly`, zappi-wallet-staging `main` (matching the workflows).
6. The first deploy after this change is the first time `functions/` and a wrangler
   config are shipped; Pages creates `_routes.json` automatically.

## Retention

Analytics Engine keeps data for 3 months
(https://developers.cloudflare.com/analytics/analytics-engine/limits/). Older rows
disappear, so export anything that needs to be kept longer.

## Querying

SQL API: `POST https://api.cloudflare.com/client/v4/accounts/<account_id>/analytics_engine/sql`
with `Authorization: Bearer <read token>` and the query as the raw body. Writes are
sampled under load, so always weight rows with `_sample_interval`.

Step funnel for one flow (how many attempts reached each step, by outcome):

```sql
SELECT blob2 AS step, blob3 AS outcome, SUM(_sample_interval * double1) AS events
FROM zappi_usage_production
WHERE blob1 = 'send' AND blob10 >= '2026-12-01'
GROUP BY step, outcome
HAVING SUM(_sample_interval * double1) >= 5
ORDER BY step, outcome
```

Failures by error code:

```sql
SELECT blob1 AS flow, blob4 AS error_code, SUM(_sample_interval * double1) AS events
FROM zappi_usage_production
WHERE blob3 = 'fail' AND blob10 >= '2026-12-01'
GROUP BY flow, error_code
HAVING SUM(_sample_interval * double1) >= 5
ORDER BY events DESC
```

Failures by build (is a regression tied to a release?):

```sql
SELECT blob11 AS build, blob1 AS flow, blob3 AS outcome, SUM(_sample_interval * double1) AS events
FROM zappi_usage_nightly
WHERE blob10 >= '2026-12-01' AND blob11 != ''
GROUP BY build, flow, outcome
HAVING SUM(_sample_interval * double1) >= 5
ORDER BY build, flow, outcome
```

Small-group rule: never report or screenshot a group with fewer than 5 events (keep
the `HAVING SUM(_sample_interval * double1) >= 5` clause on every grouped query, and
do not slice further by version, platform or day once a group would fall under 5).

## Verification after a nightly deploy

1. The `deploy-nightly.yml` log shows the functions bundle uploaded and no config
   warning; in the Pages project, Settings, Bindings lists `USAGE_STATS` with dataset
   `zappi_usage_nightly`; the Functions tab shows `/api/stats`.
2. Invalid request (writes nothing):
   `curl -i -X POST https://wallet-nightly.zappi.space/api/stats -d '{}'` gives 400;
   `curl -i https://wallet-nightly.zappi.space/api/stats` gives 405.
3. Valid request gives 204:
   `curl -i -X POST https://wallet-nightly.zappi.space/api/stats -H 'content-type: text/plain'
   -d '{"v":1,"events":[{"flow":"add_mint","step":"adding","outcome":"ok","duration":"<3s"}],"app":{"version":"0.0.0","channel":"dev","platform":"other","standalone":false}}'`
4. After a minute, query `SELECT * FROM zappi_usage_nightly LIMIT 5` and check the blob
   mapping above (the `0.0.0`/`dev` row is your test; ignore it in reports).
5. In the browser, check the CSP does not block the same-origin POST (connect-src
   already allows `'self'`).
