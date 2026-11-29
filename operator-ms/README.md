# operator module

Backend of the **operator dashboard**, an internal Web SDK team tool that shows the e2e test reports Drone uploads to S3
(`s3://paymentus-web-sdk-e2e-reports/e2e/<branch>/<build>/report.json`). It runs **inside developer-portal-ms** and switches itself on
**only in SIT (and locally)**. The dashboard UI is `apps/operator-dashboard`. Design docs: [`docs/`](docs/README.md).

```
index.ts          the ONLY public entry: registerOperator(app, opts), OPERATOR_UI_PATH
environment.ts    hard-coded SIT-only guard (exact host match on the service's own base URL)
allowed-emails.ts the email allow-list (data only): the one file to edit to add or remove a person
allowed-users.ts  validates and normalises that list
access.ts         access rule (allow-list) + login / read-only middleware
api.ts            the JSON API router (no host dependency): createApiRouter, OPERATOR_API_PATH
router.ts         registers API + dashboard files on the host (the one host-dependent file)
settings.ts       defaults + validation (bucket, region, prefix, source); nothing is required
reports/          the e2e reports feature: routes, service, aggregate, run ids, S3 / local / cached repositories
shared/           small helpers: errors, logger, cache, single-flight, pool, top-K, validation, asyncHandler
dev/              standalone dev server (`server.ts`) and sample reports (`samples/`)
tests/            every test for the module
docs/             design docs
```

## What it does

- Serves `/operator/home/*` (the built dashboard) and `/developer-portal/api/operator/reports/*` (JSON), both behind the portal's login,
  an email on the allow-list (`allowed-emails.ts`; also verified and `@paymentus.com`), and **read-only** (GET/HEAD). There is no link to it in the portal: open the URL directly.
- Reads S3 with the AWS default credential chain; lists keys (cached), reads only the reports a request returns, calculates pass rates, trends,
  top failing/flaky tests and per-run analysis. The dashboard only displays the results.
- Anywhere that is not an allowed host (production), it registers nothing and `/operator/*` is a plain 404.

| Route (under `/developer-portal/api/operator/reports`) | Purpose |
|---|---|
| `GET /runs?branch&mode&status&limit&cursor` | Page of run summaries, newest first (`limit` 1-100, default 30) |
| `GET /runs/:id` | One run with its analysis (merged test rows, counts, cause groups, sorted areas) |
| `GET /trends?branch&mode&status&limit` | Pass-rate points, `stats`, top 10 failing and flaky tests |
| `GET /branches` | Branches with runs, most recently active first |
| `GET /status` | Is report storage reachable right now, and why not (`AccessDenied`, ...) |

Errors are always `{ "error": { "code", "message", "requestId" } }`.

## How the host touches it

`src/index.ts` calls `registerOperator(...)` once (before the portal's catch-all) and defines four optional `--operator-report-*` options;
`tsconfig.json` compiles `modules/`;
`package.json` has the AWS SDK and `dev:operator`. Nothing else outside this folder needs to change. See doc 04, section 8.

## Run locally

```bash
cd services/developer-portal-ms
npm run dev                          # the full service on :7373 (needs Mongo and Oracle); its dev mode skips Auth0
cd ../../apps/operator-dashboard && npm run dev      # http://localhost:4100/operator/home/ (proxies to :7373 by default)
```

The API alone, with sample reports and no Auth0, Mongo or Oracle: `npm run dev:operator` (port 7575), then start the dashboard with `DEVELOPER_PORTAL_MS=http://localhost:7575`.
To read the real bucket instead (needs your AWS access): `AWS_PROFILE=<profile> REPORT_SOURCE=s3 npm run dev:operator`.

## Settings (all optional)

| Option | Default |
|---|---|
| `--operator-report-source` | `local` in development, `s3` elsewhere |
| `--operator-report-bucket` | `paymentus-web-sdk-e2e-reports` |
| `--operator-report-region` | `us-west-2` |
| `--operator-report-prefix` | `e2e/` |

Invalid values leave the module disabled and log why (the portal keeps running).

## Tests

`npx jest modules/operator-ms --coverage=false` (or `npm test` for the whole service). No AWS needed: S3 is mocked and the API tests use `dev/samples`.

## Extending

New feature: add a folder shaped like `reports/` (routes, service, repository), mount its router in `api.ts`; on the dashboard add `features/<name>/` and register it
in `features/registry.ts`. To move the module into its own service later, see doc 04, section 12.
