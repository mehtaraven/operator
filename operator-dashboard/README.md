# operator-dashboard

Internal dashboard for the Web SDK team: the e2e test reports Drone uploads after each run. It is a React app, served by developer-portal-ms at
**`/operator/home/`** to signed-in users on an email allow-list (`security/allowed-users.ts` in the operator module; verified `@paymentus.com` emails only), **in SIT only** (the server decides by environment; any other host returns 404).
There is no link to it in the developer portal: open `/operator/home/` directly (you sign in through the portal first). It looks like the portal (same navy bar, fonts, colors, footer) and shares the portal's
light/dark preference (`localStorage.theme`).

The app only renders. Every number (pass rates, counts, trends, cause groups) is calculated by the **operator module** of developer-portal-ms
(`services/developer-portal-ms/modules/operator-ms`), and the browser only ever calls the same-origin API `/developer-portal/api/operator/reports/*`.
Design docs: `services/developer-portal-ms/modules/operator-ms/docs/`.

## Structure

```
public/            logo and favicon (copied from the portal)
index.html         fonts (same Google Fonts as the portal)
vite.config.ts     base /operator/home/, dev proxy to the API
src/
  main.tsx         QueryClient (retries only transient errors) + router
  App.tsx          portal-style top bar and footer; routes generated from the feature registry
  styles.css       the portal's design tokens (light and dark)
  lib/             http client (the one place that calls fetch), formatting, useTheme
  ui/              shared building blocks (status badges, skeletons, QueryState, LineChart)
  features/
    feature.ts     the DashboardFeature contract
    registry.ts    list of features
    reports/       e2e reports: api hooks, pages (runs, run detail, trends), storage-status banner
```

**Add a feature:** create `src/features/<name>/` with an `index.tsx` exporting a `DashboardFeature` (routes + nav), add it to `registry.ts`, and use `getJson` for data.
Pair it with a feature folder in the operator module; keep calculations there.

## Install

Like the services, installs go through the company CodeArtifact registry (`.npmrc`, token from the environment):

```bash
cd developer-portal
. scripts/codeartifact.sh          # sets CODEARTIFACT_AUTH_TOKEN (needs AWS login)
cd apps/operator-dashboard && npm install
```

## Run locally

The browser always calls `/developer-portal/api/operator/*`; the Vite dev server sends it on without rewriting.

| Mode | Start | Open |
|---|---|---|
| **Quick** (sample data, no login) | `npm run dev:operator` in `services/developer-portal-ms` (port 7575), then here: `DEVELOPER_PORTAL_MS=http://localhost:7575 npm run dev` | http://localhost:4100/operator/home/ |
| **Real S3 data** | `AWS_PROFILE=<profile> REPORT_SOURCE=s3 npm run dev:operator`, then here: `DEVELOPER_PORTAL_MS=http://localhost:7575 npm run dev` | same |
| **Through the full service** | `npm run dev` in `services/developer-portal-ms` (port 7373; needs Mongo and Oracle), then here: `npm run dev` (7373 is the default). It reads the real bucket by default; set `ENVIRONMENT` to `"local"` in the operator module's `settings.ts` for sample data | same |
| **As deployed in SIT** | `npm run build`, copy `build/` to `services/developer-portal-ms/dist/operator/build/`, start the service | http://localhost:7373/operator/home/ |

If report storage cannot be read (for example `AccessDenied`), a red banner at the top of the runs and trends pages says why; it comes from `GET /reports/status`.

## Scripts

`npm run build` (type check + Vite build to `build/`), `npm test` (Vitest; there are no test files, and `--passWithNoTests` keeps CI green), `npm run typecheck`.

## CI

Drone's `build-app` step runs `npm ci && npm test && npm run build` here (it has the registry token), and `developerPortal.Dockerfile` copies `build/` into the image.
Changes under `apps/operator-dashboard/` trigger the developer-portal-ms image build.
