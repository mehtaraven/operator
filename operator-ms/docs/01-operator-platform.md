# 01 · Operator platform (pixel-operator-ms + operator dashboard)

**Status:** Partly superseded by [04](04-embedded-in-developer-portal-ms.md) · **Date:** 2026-11-05 · **Refined by:** [02 SIT hosting and opt-in](02-sit-hosting-and-opt-in.md)

> **Partly superseded by [04 · Operator module inside developer-portal-ms](04-embedded-in-developer-portal-ms.md).** The backend no longer runs as a separate `pixel-operator-ms` service: it is a self-contained module inside developer-portal-ms (`services/developer-portal-ms/modules/operator-ms/`). Everything in this document about the standalone service (its own pod, HTTPS, probes, service token / auth modes, `pixel-operator-ms-url`, the Helm/Argo/DevOps steps) is **historical**. Still valid: the problem and goals, the dashboard design, the API behaviour, the gateway rules (login, staff, read-only), the SIT-only goal, the security layers. The portal's Operator button was **removed**, and access is now an email allow-list (see [04](04-embedded-in-developer-portal-ms.md), section 6a).


Internal tooling for the Web SDK team. First feature: the **e2e test report dashboard** (PSDK-917). Built to grow into
team automation (scheduled jobs, notifications, housekeeping) without restructuring. Hosted only in developer-portal
SIT; see doc 02.

## Why it is shaped this way

The first version kept the React app in this repo, served it from the API process, and did data work in the browser
(branch lists, filters, pass rates, averages, merging tests with failures, grouping causes). The rules now are:

1. **The UI lives in `developer-portal`** (`apps/operator-dashboard`), behind the portal's Auth0 login.
2. **The backend owns all data logic.** S3 access, parsing, filtering, pagination, aggregation and caching happen in
   `pixel-operator-ms`. The browser renders what it gets and keeps only view state (selected row, search box).
3. **The browser never reaches the service directly.** developer-portal-ms is the gateway: it checks the session and the
   staff rule, strips user credentials, and allows GET only.
4. **Easy to extend.** One folder per feature on both sides, one small contract each, one wiring point each.

## Architecture

```
Browser  (developer-portal SIT /operator/home/, Auth0 session cookie)
   │  GET /developer-portal/api/operator/<feature>/...
   ▼
developer-portal-ms  (services/developer-portal-ms/src/operator.ts; only where --pixel-operator-ms-url is set)
   │  signed in + verified @paymentus.com email, GET/HEAD only, cookies stripped
   ▼
pixel-operator-ms  /operator/v1/<feature>/...   (this service: ClusterIP only, HTTPS, no CORS, no static files)
   │  IRSA role, read-only
   ▼
S3  s3://paymentus-web-sdk-e2e-reports/e2e/<branch>/<build>/report.json   ← Drone `upload-e2e-reports`
```

| Piece | Repo / path | Port (local) |
|---|---|---|
| Report producer | `packages/pixels/test/e2e/reporters/summary-reporter.ts` + Drone `upload-e2e-reports` | — |
| API | `pixel-operator-ms/` | 7575 |
| Gateway | developer-portal `services/developer-portal-ms/src/operator.ts` | 7373 |
| UI | developer-portal `apps/operator-dashboard/` | 4100 (dev) |

## Backend (pixel-operator-ms)

Layout: `main.ts` (wiring) → `app.ts` (HTTP shell) → `src/<feature>/` (routes → service → repository). Details and API
table: [`../README.md`](../README.md) (now the module README).

Key decisions:

| Concern | Decision |
|---|---|
| Listing cost | Run list comes from `ListObjectsV2` only (key → branch/build, `LastModified` → order). Bodies are read only for the runs a request returns: never "download the bucket". |
| Filters | `branch` is applied on the listing (free); `mode`/`status` need bodies, so scanning is capped (`REPORT_MAX_SCAN`) and a cursor lets the client continue. |
| Pagination | Cursor = `<storedAt>~<id>`, located by binary search, O(log n); stable when new runs are uploaded between pages. |
| Caching | Listing: TTL (30 s) + single-flight + stale-if-error. Reports: LRU (immutable per build, misses not cached). HTTP `Cache-Control`: lists 30 s, a run's report `immutable`. |
| Aggregation | Pure functions in `reports/aggregate.ts`: trends + stats, top-10 failing/flaky via size-K heap (O(n log K)), `analyzeRun` (merged rows, counts, cause groups, sorted areas). |
| Ids | `<base64url(branch)>.<build>`, strictly validated, canonical-only; storage keys are rebuilt from validated parts under the fixed prefix, so no request can address another key. |
| Errors | One envelope `{ error: { code, message, requestId } }`; S3 outages → 503 + `Retry-After`; unknown errors → 500 without details. |
| Config | Chart CLI flags (`--port`, `--ssl-key`, `--ssl-cert`) over environment, validated at startup, all problems reported at once. Caller trust is `network` (SIT) or `token`; see doc 02. |
| Security | No CORS, strict headers, read-only IAM, no static AWS keys, request ids for correlation, optional constant-time token check. |

## Gateway (developer-portal-ms)

`src/operator.ts` registers both the API proxy and the UI, **only when `--pixel-operator-ms-url` is set** (doc 02):

- `/developer-portal/api/operator/*` → `<pixel-operator-ms>/operator/v1/*`. 401 (not signed in), 403 (not staff),
  405 (non-GET), 502 with a generic message when the service is down. Options: `--pixel-operator-ms-url`
  (enables the feature), `--pixel-operator-service-token` (optional; only for token mode).
- `/operator/home/*` → static SPA from `<ui-build-path>/operator/build`, same cache and login-redirect rules as `/home`.
- Access rule (superseded): originally any verified `@paymentus.com` email. It is now `email_verified === true`, a `@paymentus.com` email AND membership of the
  allow-list in `modules/operator-ms/allowed-emails.ts` (see doc 04, section 6a).

## UI (apps/operator-dashboard)

Vite + React + TypeScript, TanStack Query, React Router (basename `/operator/home`). Filters and range live in the URL
so views are shareable. `lib/http.ts` is the only code that calls `fetch`. See its README.

## Adding things

| To add | Backend | UI |
|---|---|---|
| A new endpoint on reports | method on `ReportsService` + route in `reports/routes.ts` + test | hook in `features/reports/api.ts` |
| A new feature (e.g. notifications, LLM failure analysis) | `src/<name>/` with `routes.ts` returning a `Feature`; add to `buildFeatures()` in `main.ts` | `features/<name>/index.tsx` exporting a `DashboardFeature`; add to `features/registry.ts` |
| A write action | add the route; then widen `ALLOWED_METHODS` in the gateway deliberately, with an audit log | mutation hook |
| A scheduled job (future) | new entry point that builds the same services as `main.ts` and calls them (no HTTP); run as a K8s CronJob on the same image | — |

## Deployment

SIT only. The full checklist with ready-to-paste values is in
[02 · SIT hosting and opt-in, section 10](02-sit-hosting-and-opt-in.md#10-deployment-checklist).

## Running locally

Both new projects install through CodeArtifact (`.npmrc` with `${CODEARTIFACT_AUTH_TOKEN}`, like every other module):
run `. scripts/codeartifact.sh` in the repo first, then `npm install`.

| Mode | What to start | Open |
|---|---|---|
| **Quick** (sample data, no login) | `pixel-operator-ms`: `npm run dev` (:7575) + `apps/operator-dashboard`: `npm run dev` (:4100) | **http://localhost:4100/operator/home/** |
| **Real S3 data** | same, backend started with `AWS_PROFILE=east REPORT_SOURCE=s3 npm run dev` | same |
| **Through the gateway** | + developer-portal-ms `npm run dev` (:7373, needs Mongo + Oracle; its dev config sets `--pixel-operator-ms-url`); dashboard with `DEVELOPER_PORTAL_MS=http://localhost:7373` | same |
| **As in production** | dashboard `npm run build`, copy `build/` to `services/developer-portal-ms/dist/operator/build/`, start the gateway | **http://localhost:7373/operator/home/** |

In Quick mode the dashboard's dev proxy does the gateway's path rewrite itself (`/developer-portal/api/operator/x` →
`/operator/v1/x` on :7575). Direct API checks: `http://localhost:7575/alive`,
`http://localhost:7575/operator/v1/reports/runs`. Hostile input must fail cleanly:
`/operator/v1/reports/runs/..%2F..%2Fetc` → 400, `?limit=1000` → 400.

## CI

- paymentus-web-sdk `.drone-k8s.yml`: when `pixel-operator-ms/package.json` changes, `build-backend-app` runs
  `npm ci && npm test && npm run build && npm prune --omit=dev`; the image is built and pushed as
  `paymentus-pixel-operator-ms`.
- developer-portal `.drone*.yml`: changes under `apps/operator-dashboard/` trigger the developer-portal-ms image;
  `build-app` runs `npm ci && npm test && npm run build` for the dashboard (with the registry token) and the Dockerfile
  copies `build/`.
