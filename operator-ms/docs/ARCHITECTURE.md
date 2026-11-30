# Operator Dashboard — Architecture

## What This System Does

The Operator Dashboard lets the Web SDK team view Playwright e2e test results.

When the Drone CI pipeline runs the e2e tests, it uploads a `report.json` file to an AWS S3 bucket. The operator system reads those files and displays them in a web dashboard. That's the whole job.

There are two parts:
- **operator-ms** — a Node.js module (plugged into the existing `developer-portal-ms` server) that reads from S3 and serves a JSON API
- **operator-dashboard** — a React app (a Vite build, served as static files) that calls the API and renders the data

---

## Data Flow

```
┌─────────────────────────────────┐
│   Drone CI pipeline             │
│   npx playwright test           │
│   custom reporter writes        │
│   report.json                   │
└──────────────┬──────────────────┘
               │ uploads
               ▼
┌─────────────────────────────────┐
│   AWS S3 bucket                 │
│   e2e/<branch>/<build>/         │
│   report.json                   │
└──────────────┬──────────────────┘
               │ reads on request
               ▼
┌─────────────────────────────────┐
│   operator-ms                   │
│   (Node.js module inside        │
│   developer-portal-ms)          │
│                                 │
│   serves JSON API at:           │
│   /developer-portal/api/        │
│   operator/reports/...          │
└──────────────┬──────────────────┘
               │ same-origin fetch
               │ (Auth0 cookie)
               ▼
┌─────────────────────────────────┐
│   operator-dashboard            │
│   (React SPA at /operator/home/)│
│                                 │
│   displays runs, detail,        │
│   trends, filters               │
└──────────────┬──────────────────┘
               │ viewed by
               ▼
┌─────────────────────────────────┐
│   Web SDK team member's browser │
└─────────────────────────────────┘
```

---

## Step-by-Step: How a Report Gets from Playwright to the Screen

1. The Drone CI pipeline runs `npx playwright test`.
2. The custom Playwright reporter writes `report.json` with test results, metadata, and failure details.
3. The pipeline uploads `report.json` to S3 at the path `e2e/<branch>/<buildNumber>/report.json`.
4. A team member opens the dashboard at `https://devportal-sit.paymentus.io/operator/home/`.
5. The browser sends a `GET /developer-portal/api/operator/reports/runs` request (same origin, so the Auth0 session cookie goes with it automatically).
6. `operator-ms` receives the request, checks the Auth0 session against the allow-list.
7. `S3ReportRepository.listRuns()` does a cheap `ListObjectsV2` call to get all keys in the bucket — no report bodies are downloaded yet.
8. Each key is parsed into `{ branch, build }` and sorted newest-first.
9. For the current page (default: 30 runs), `GetObject` is called for each run's `report.json`.
10. The JSON is validated and processed, then returned to the browser as structured JSON.
11. The React dashboard renders the data as a table, charts, and detail views.

---

## The 5 API Endpoints

All endpoints live under `/developer-portal/api/operator/reports`.

| Method | Path | What it returns |
|--------|------|-----------------|
| `GET` | `/runs` | Paginated list of run summaries, newest first. Query params: `branch`, `mode`, `status`, `limit`, `offset`. |
| `GET` | `/runs/:id` | Full report for one run including per-test analysis, failure causes, and area breakdown. |
| `GET` | `/trends` | Pass-rate chart data and the most failing/flaky tests over recent runs. |
| `GET` | `/branches` | All branches that have stored runs, most recently active first. |
| `GET` | `/status` | Whether S3 is reachable right now. Used by the dashboard's warning banner. |

### Pagination

Runs use offset-based pagination:
- First page: `GET /runs` (offset defaults to 0)
- Next page: `GET /runs?offset=30` (use the `nextOffset` value from the previous response)
- `nextOffset` is `null` when there are no more runs

---

## Run IDs

A run ID is simply `branch~build` — for example `feature/my-branch~42`.

The tilde (`~`) is used as a separator because it never appears in Drone branch names or build numbers. This makes IDs human-readable and easy to debug — no encoding tricks needed.

---

## The Two Storage Backends

### S3 (SIT — the default)

- Reads from the `paymentus-web-sdk-e2e-reports` bucket, key prefix `e2e/`.
- Uses the AWS default credential chain: IRSA role in the Kubernetes cluster, `AWS_PROFILE` locally.
- Configured via settings passed to `resolveSettings()`: `operatorReportBucket`, `operatorReportRegion`, `operatorReportPrefix`.

### Local files (for testing)

- Reads `report.json` files from the `dev/samples/` folder.
- Chosen by the `ENVIRONMENT` constant at the top of `settings.ts`. It is `"SIT"` by default (S3). To test locally, change it to `"local"`, restart, and change it back before committing.
- The standalone dev server (`npm run dev:operator`) always uses the samples. To point it at the real bucket: `REPORT_SOURCE=s3 AWS_PROFILE=<your-profile> npm run dev:operator`

---

## Access Control

The dashboard is restricted to a fixed allow-list of `@paymentus.com` email addresses defined in `security/allowed-users.ts`.

**A user can access the dashboard only if ALL THREE are true:**
1. They are signed into the Developer Portal (active Auth0 session).
2. Their email address is verified in Auth0.
3. Their email is in the allow-list in `security/allowed-users.ts`.

**To add someone:** add their lowercase `@paymentus.com` address to `security/allowed-users.ts`, keeping the list sorted A–Z, and deploy.

**Environment guard:** The module is completely disabled unless it's running on `localhost` or `devportal-sit.paymentus.io`. On any other host the routes don't exist at all. This is enforced in code, not in deployment config.

---

## How to Run Locally

**Backend only** (reads the 3 sample reports from `dev/samples/`):
```bash
cd operator-ms
npm run dev:operator
# API: http://localhost:7575/developer-portal/api/operator/reports/runs
```

**Frontend** (Vite dev server, proxies API calls to the portal):
```bash
cd operator-dashboard
npm run dev
```
