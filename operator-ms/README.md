# operator module

Backend of the **operator dashboard**, an internal Web SDK team tool that shows the e2e test reports Drone uploads to S3
(`s3://paymentus-web-sdk-e2e-reports/e2e/<branch>/<build>/report.json`). It runs **inside developer-portal-ms** and switches itself on
**only in SIT (and on localhost)**. The dashboard UI is `operator-dashboard`.

**Start with [`docs/CODE-FLOW.md`](docs/CODE-FLOW.md)**: the complete walkthrough of how the module starts, how a request flows through it, and what every file and function does. [`docs/FILES.md`](docs/FILES.md) is the index of all documents.

```
index.ts          the ONLY public entry: registerOperator(app, opts), OPERATOR_UI_PATH
router.ts         STARTUP: registers the API + dashboard files on the host (the one file that imports from the host)
api.ts            builds the JSON API router: createApiRouter, OPERATOR_API_PATH
settings.ts       the ENVIRONMENT switch (SIT or local) + S3 bucket/region/prefix defaults and validation
security/         environment.ts (host check), access.ts (login + allow-list guards),
                  allowed-users.ts (the email list, the one file to edit to add or remove a person),
                  http.ts (request id, security headers, error responses)
reports/          the feature: routes, service, aggregate, run ids, types, S3 and local repositories
shared/           small helpers: errors, logger, validation, asyncHandler
dev/              standalone dev server (`server.ts`) and sample reports (`samples/`)
docs/             documentation
```

## What it does

- Serves `/operator/home/*` (the built dashboard) and `/developer-portal/api/operator/reports/*` (JSON), both behind the portal's login,
  an email on the allow-list (`security/allowed-users.ts`; also verified and `@paymentus.com`), and **read-only** (GET/HEAD). There is no link to it in the portal: open the URL directly.
- Reads S3 with the AWS default credential chain. It lists the bucket on every request (no cache), reads only the reports a request needs, and calculates pass rates, trends,
  top failing/flaky tests and per-run analysis. The dashboard only displays the results.
- Anywhere that is not an allowed host (anything other than SIT or localhost), it registers nothing and `/operator/*` is a plain 404.

| Route (under `/developer-portal/api/operator/reports`) | Purpose |
|---|---|
| `GET /runs?branch&mode&status&limit&offset` | Page of run summaries, newest first (`limit` 1-100, default 30; `offset` 0-10000, default 0; the response has `nextOffset`, `null` on the last page) |
| `GET /runs/:id` | One run with its analysis (merged test rows, counts, cause groups, sorted areas). The id is `branch~build` and must be URL-encoded because a branch can contain `/` |
| `GET /trends?branch&mode&status&limit` | Pass-rate points, `stats`, top 10 failing and flaky tests |
| `GET /branches` | Branches with runs, most recently active first |
| `GET /status` | Is report storage reachable right now, and why not (`AccessDenied`, ...) |

Errors are always `{ "error": { "code", "message", "requestId" } }`.

## Where reports come from: the ENVIRONMENT switch

One constant at the top of `settings.ts`:

```ts
const ENVIRONMENT: "SIT" | "local" = "SIT";
```

- `"SIT"` (default): the real S3 bucket. This is what SIT uses, nothing to configure.
- `"local"`: the sample files in `dev/samples/`, no AWS access needed. To test locally, change it, restart, and change it back before committing.

## How the host touches it

This module only does something because the **host service** (`services/developer-portal-ms`) calls it. The host code is not in this folder. This list comes from the earlier design doc (dated 2026-11-06, kept in git history), so confirm it against the real host files:

| Host file | What it does for this module |
|---|---|
| `src/index.ts` | Calls `registerOperator(...)` **once**, before the portal's catch-all. Defines the optional `--operator-report-*` command-line options. Allows the login `fromUrl` redirect for `/operator/home`. The portal's own `--auth0-base-url` is passed in as `auth0BaseUrl` |
| `src/portal-ui.ts` | Exports the three helpers `router.ts` imports (`isDocumentRequest`, `noStore`, `spaCacheHeaders`). Its no-store policy also covers `/operator/home` |
| `tsconfig.json` | Compiles `modules/` (the old doc says tests and the dev server were excluded) |
| `package.json` | Has `@aws-sdk/client-s3` and the `dev:operator` script |
| Drone `build-app` step and `developerPortal.Dockerfile` | Build the dashboard and copy its `build/` into the image. The service starts at `./dist/src/index.js` |

The one import this folder makes from the host is `../../src/portal-ui` (in `router.ts`), so the folder must stay at the same depth.

## Run locally

```bash
cd services/developer-portal-ms
npm run dev                          # the full service on :7373 (needs Mongo and Oracle); its dev mode skips Auth0
cd ../../apps/operator-dashboard && npm run dev      # http://localhost:4100/operator/home/ (proxies to :7373 by default)
```

The full service reads the real bucket by default, so it needs AWS access. For sample data set `ENVIRONMENT` to `"local"` in `settings.ts`.

The API alone, with sample reports and no Auth0, Mongo or Oracle: `npm run dev:operator` (port 7575), then start the dashboard with `DEVELOPER_PORTAL_MS=http://localhost:7575`.
This dev server always uses the samples and ignores `ENVIRONMENT`. To read the real bucket instead (needs your AWS access): `AWS_PROFILE=<profile> REPORT_SOURCE=s3 npm run dev:operator`.

## Settings (all optional)

| Option | Default |
|---|---|
| `--operator-report-source` | ignored. The source is the `ENVIRONMENT` constant in `settings.ts` |
| `--operator-report-bucket` | `paymentus-web-sdk-e2e-reports` |
| `--operator-report-region` | `us-west-2` |
| `--operator-report-prefix` | `e2e/` |

Invalid values leave the module disabled and log why (the portal keeps running).

## Extending

New feature: add a folder shaped like `reports/` (routes, service, repository), mount its router in `api.ts`; on the dashboard add `features/<name>/` and register it
in `features/registry.ts`.
