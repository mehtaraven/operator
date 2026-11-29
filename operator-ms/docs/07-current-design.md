# 07 · Current design (how it works now)

**Status:** Implemented (not yet run in SIT) · **Date:** 2026-11-11 · **Consolidates:** 01–05 (those keep the history; this is the one-page picture)

## Summary

An internal dashboard for the Web SDK team that shows the e2e test reports Drone uploads to S3. The **backend is a module inside developer-portal-ms** (no separate service or pod), the **frontend is a React app** served by that same service, access is **SIT only** and limited to an **email allow-list**, and there is **no link to it in the portal**.

## Context / Why

- Wanted: deployable through the normal developer-portal flow, with no argo / Helm / Terraform work, so no new pod.
- Internal only: nothing about it is advertised in the consumer-facing portal (Eliot), and only named people may use it (Anand).
- Easy to extend later (more dashboards, analysis jobs), with one clear entry point so it can be lifted out into its own service if ever needed.

## System

```mermaid
flowchart LR
  subgraph Drone["paymentus-web-sdk (CI)"]
    R[e2e reporter<br/>summary-reporter.ts] --> U[upload-e2e-reports step]
  end
  U -->|report.json per run| S3[(S3 bucket<br/>paymentus-web-sdk-e2e-reports)]

  subgraph DP["developer-portal-ms (one pod, SIT)"]
    G[environment guard<br/>SIT / localhost only] --> A[access guards<br/>login + allow-list + read-only]
    A --> API[operator API<br/>reports service + cache]
    A --> UI[static dashboard files<br/>/operator/home/]
  end
  API -->|AWS default credential chain| S3
  B([Browser: allowed person]) -->|"/operator/home/"| UI
  B -->|"/developer-portal/api/operator/reports/*"| API
```

## Pieces and where they live

| Piece | Where | Role |
|---|---|---|
| e2e reporter + Drone upload | `paymentus-web-sdk`: `packages/pixels/test/e2e/reporters/summary-reporter.ts`, `.drone-k8s.yml` | Produces a rich `report.json` per run and uploads it to S3 |
| Backend module | `developer-portal/services/developer-portal-ms/modules/operator-ms/` | All reading and calculation: lists S3 keys (cached), reads only the reports a request needs, computes pass rates, trends, top failing/flaky tests, per-run analysis |
| Frontend | `developer-portal/apps/operator-dashboard/` | React app that only displays what the API returns; styled like the portal (shared light/dark preference) |
| Host edits | `src/index.ts` (one `registerOperator(...)` call, four optional `--operator-report-*` options, and `/operator/home` allowed as a post-login return URL), `src/portal-ui.ts` (no-store headers for the path), `package.json` (`dev:operator` script), `developerPortal.Dockerfile` (copies the built dashboard to `/app/operator/build`) | Mount the module, share three small helpers, ship the dashboard in the image |
| Build config | `tsconfig.json` already includes `modules/` and excludes `modules/**/tests/` and `modules/**/dev/` | The module compiles with the service; its tests and dev server do not ship |

Module layout (one public entry, `index.ts`; only `router.ts` touches the host):

```
modules/operator-ms/
  index.ts           public entry: registerOperator, OPERATOR_UI_PATH
  environment.ts     hard-coded allowed hosts (SIT, localhost, 127.0.0.1)
  allowed-emails.ts  email allow-list: frozen, data only (the one file to edit to add/remove a person)
  allowed-users.ts   validates and normalises that list (trim, lower-case, de-duplicate into a Set)
  access.ts          allow-list rule, login and read-only middleware
  router.ts          registers API + dashboard files on the host (the only file that imports host code)
  api.ts, reports/   the JSON API and the e2e reports feature
  settings.ts        optional S3 overrides with safe defaults, validated up front
  shared/            errors, logger, caches, helpers
  dev/               standalone dev server + sample reports
  tests/  docs/      unit and integration tests (S3 mocked); these docs
```

Frontend (`apps/operator-dashboard/src`):

```
App.tsx              top bar, theme toggle, routes
features/registry.ts the list of dashboard features (today only `reports`)
lib/  ui/            hooks and shared components
```

## Request flow

```mermaid
sequenceDiagram
  autonumber
  actor P as Allowed person
  participant D as developer-portal-ms
  participant S as S3
  P->>D: GET /operator/home/ (direct link)
  D->>D: environment allowed? signed in? on the list?
  alt not signed in
    D-->>P: redirect to /login, then back
  else signed in, not on the list
    D-->>P: 403
  else allowed
    D-->>P: dashboard files
    P->>D: GET /developer-portal/api/operator/reports/runs
    D->>S: list keys (cached), read the needed reports
    S-->>D: report.json files
    D-->>P: runs, trends, analysis as JSON
  end
```

## Access, in one place

Every request passes these checks in order, and any failure stops it:

| # | Check | Where | If it fails |
|---|---|---|---|
| 1 | Environment: hostname of `--auth0-base-url` is exactly SIT, `localhost` or `127.0.0.1` | `environment.ts`, at start-up | Nothing is registered; `/operator/*` is a 404 (this is what production gets) |
| 2 | Allow-list is well formed | `allowed-users.ts`, at start-up | Module stays disabled and the reason is logged (the portal itself keeps running); the log does not print the entries |
| 3 | Method is GET or HEAD (API only) | `access.ts` | 405 |
| 4 | Signed in through the portal's Auth0 session | `access.ts` | Page: redirect to `/login?fromUrl=…`; script, style or API call: 401 |
| 5 | Verified email (`email_verified === true`) ending in `@paymentus.com` **and** on `OPERATOR_ALLOWED_EMAILS` | `access.ts` | 403 |

Local development (`NODE_ENV=development` or `devMode=true`) skips checks 4 and 5 so the dashboard works without Auth0. Details, status codes and how to change the list are in [05](05-urls-and-access.md).

### The allow-list

- **One data file, no logic:** `allowed-emails.ts` holds `OPERATOR_ALLOWED_EMAILS` as a frozen `as const` array, so adding or removing a person is a one-line diff and nothing can change it at run time. It holds emails only, no secrets.
- **Validated before use:** `parseAllowedEmails` trims, lower-cases and de-duplicates into a `Set` (one O(1) lookup per request). A blank or malformed entry throws instead of being skipped, because skipping would hide a typo that locks someone out. An empty list admits nobody (fail closed).
- **Defence in depth:** the `@paymentus.com` and verified-email checks stay even though the list is explicit, so a mistaken non-company entry can never grant access.
- **CI enforces the rules:** `tests/allowed-users.spec.ts` fails the build if the list is empty, has a duplicate, is unsorted, has an upper-case or non-`@paymentus.com` entry, or is not frozen.
- **Changing it:** edit the file, get a peer review, deploy to SIT. No argo, Helm or Terraform change.

## Key decisions

| Decision | Reason | Where recorded |
|---|---|---|
| Backend is a module inside developer-portal-ms | No pod, so no argo/Helm/Terraform; one deploy | 04 |
| Hard-coded SIT/localhost guard | Production cannot expose it by accident | 04 |
| Read-only API | The dashboard only reads; blocks writes and cross-site tricks | 05 |
| No portal link or flag | Requested; also less code | 05 |
| Email allow-list in its own frozen data file, validated at start-up | Reviewed in a PR, no infra; one-line changes; typos fail CI or disable the module instead of failing open | 05 |
| Domain and verified-email checks kept on top of the list | A wrong entry cannot let in a non-company address | 05 |
| All calculation in the backend, UI only renders | One place for the numbers, UI stays thin | 01 |
| S3 through the AWS default credential chain | No keys in config; uses the pod's role | 04 |

## Performance notes

- S3 listings are cached with a short TTL; run reports are fetched on demand and held in an LRU cache; concurrent identical requests share one fetch (single-flight); fetches are bounded by a concurrency pool; scans are capped (`maxScan`); top-K selection avoids sorting everything.
- Allow-list lookup is one set lookup per request.

## Extending

New feature: add a folder shaped like `reports/` (routes, service, repository) and mount its router in `api.ts`; on the dashboard add `features/<name>/` and register it in `features/registry.ts`. To split the module into its own service later, see 04, section 12.

## Risks / open questions

- Not verified: the UI in a browser, anything in SIT, the SIT pod's S3 read permission, SIT's Auth0 `email_verified`, the enriched reporter on a real run.
- The pod's S3 permission is the only outside dependency; `/reports/status` and the dashboard banner show the reason if it fails.
- Allow-list changes need a deploy.
- The development bypass (checks 4 and 5 skipped) is driven by `NODE_ENV` / `devMode`. The SIT and prod charts do not set them (checked in `terraform-helm`), but the older `developer-portal-local` chart sets `NODE_ENV=development` with a `127.0.0.1` base URL. Not verified whether its image contains this module or is reachable from outside; check before the first deploy.
- Before pushing: restore `${CODEARTIFACT_AUTH_TOKEN}` in `.npmrc`, remove the `TEMPORARY (PSDK-917 testing)` lines in `.drone-k8s.yml`, gitignore `apps/operator-dashboard/.vite/`.
