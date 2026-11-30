# Operator MS — File Reference

Every file in `operator-ms` and `operator-dashboard`, with a one-line description of what it does.
When something breaks or you need to change something, this is the place to look first.

---

## `operator-ms/` — the backend

### Root files

| File | What it does |
|------|--------------|
| `index.ts` | Public entry point. The host portal imports only from this file. |
| `router.ts` | Mounts the dashboard and API on the host Express app. Wires security, storage, and routes together. |
| `api.ts` | Creates the JSON API Express router. Picks storage backend, wires it to the service, mounts routes. |
| `settings.ts` | Holds the `ENVIRONMENT` switch (`"SIT"` reads S3, `"local"` reads the samples) and the S3 bucket, region, prefix defaults with validation. |

---

### `security/` — all access control and HTTP security in one place

| File | What it does |
|------|--------------|
| `environment.ts` | Startup guard. The whole module is silently disabled on any host not in the allowed list. |
| `access.ts` | Per-request auth middleware. `apiGuard` protects API calls. `uiGuard` protects UI pages. |
| `allowed-users.ts` | The hardcoded allow-list of people who may use the dashboard. **Edit this file to add or remove access.** |
| `http.ts` | Express middleware: request ID, request logging, security headers, error response formatter. |

---

### `reports/` — the core feature

| File | What it does |
|------|--------------|
| `types.ts` | All TypeScript types: the shape of `report.json`, API response shapes, and internal data structures. |
| `repository.ts` | The storage interface (`listRuns`, `getReport`, `ping`) that all backends implement. Also validates report JSON. |
| `s3-repository.ts` | Reads from AWS S3. Lists keys and downloads `report.json` files. |
| `local-repository.ts` | Reads from local disk files. Used in development instead of S3. |
| `service.ts` | Business logic: list runs with pagination, get a run's detail, get trends, list branches, check storage status. |
| `routes.ts` | HTTP layer: 5 Express route handlers that validate inputs and call the service. No business logic here. |
| `run-id.ts` | Encodes/decodes run IDs in `branch~build` format. Validates branch names and build numbers. |
| `aggregate.ts` | Computes derived data: pass rates, trend chart points, top 10 failing/flaky tests, failure cause groups. |

---

### `shared/` — small utilities used across the module

| File | What it does |
|------|--------------|
| `async-handler.ts` | Wraps async Express routes so a thrown error reaches the error handler (Express 4 doesn't do this automatically). |
| `errors.ts` | `HttpError`, `ConfigError`, and helpers (`badRequest`, `notFound`, `upstreamUnavailable`). |
| `logger.ts` | Minimal JSON logger. One JSON object per line on stdout. No external dependencies. |
| `validate.ts` | Query string validators. Each throws a 400 on invalid input. |

---

### `dev/` — local development

| File | What it does |
|------|--------------|
| `server.ts` | Standalone dev server (port 7575). Runs just the API without the full portal. |
| `samples/` | Three sample `report.json` files used when running the dev server locally. |

---

## `operator-dashboard/src/` — the React frontend

| File | What it does |
|------|--------------|
| `main.tsx` | App entry point. Sets up React Query and the router. |
| `App.tsx` | App shell: navbar, footer, routes, 404 page. |
| `styles.css` | All CSS. |
| `index.html` | HTML template. |
| `features/feature.ts` | TypeScript interface defining what a "feature" is: nav links + routes. |
| `features/registry.ts` | List of all features. Currently only reports. Add a new feature here. |
| `features/reports/index.tsx` | Registers the 3 report pages and their nav links. |
| `features/reports/types.ts` | TypeScript types mirroring the API response shapes. |
| `features/reports/api.ts` | React Query hooks for every API endpoint. |
| `features/reports/RunsPage.tsx` | Main runs list: summary tiles, filters, data table. |
| `features/reports/RunDetailPage.tsx` | Run detail: tests list, failure causes, areas tabs. |
| `features/reports/TrendsPage.tsx` | Trends: line charts and most failing/flaky test tables. |
| `features/reports/RunFilters.tsx` | Branch and mode filter dropdowns. |
| `features/reports/StorageBanner.tsx` | Warning banner when S3 is unreachable. |
| `features/reports/TestDetail.tsx` | Right-side panel showing full detail for a selected test. |
| `lib/http.ts` | The single `fetch()` wrapper. Handles 401 redirects and error responses. |
| `lib/format.ts` | Display formatting: dates, durations, percentages, pluralisation. |
| `lib/useTheme.ts` | Dark/light mode toggle, shared with the Developer Portal via localStorage. |
| `ui/Status.tsx` | Reusable components: `StatusBadge`, `StackBar`, `QueryState`, `Skeleton`, `Empty`. |
| `ui/LineChart.tsx` | SVG line chart with hover tooltip. Used on the Trends page. |

---

## Documentation (`docs/`)

| File | What it covers |
|------|---------------|
| `ARCHITECTURE.md` | The full system: data flow diagram, step-by-step walkthrough, API endpoint table, how to run locally. |
| `FILES.md` | This file. Every file listed with a one-line description + grouped views. |
| `S3-ACCESS.md` | Short version: how S3 is accessed, the two operations used, how AWS credentials work, what happens when S3 is down. |
| `S3-FLOW.md` | **The full S3 story:** where it happens, what is used, every config value, credentials, exact S3 calls per endpoint, what happens to the data, errors, permissions, how to test by hand. With mermaid diagrams. |
| `CONFIG.md` | Every configuration option, hardcoded value, validation rule, and how to override for local dev. |
| `SECURITY-AND-ENDPOINTS.md` | The UI URL, all 3 security layers, how Auth0 is shared, what `uiGuard` does, the two helpers in `router.ts`. |
| `UI-GUARD.md` | Deep dive into `uiGuard` — what it is, why it is needed, the 4 scenarios it handles, the full decision tree. |
| `FAQ.md` | 26 questions people are likely to ask about operator-ms, with answers (access, S3, limits, troubleshooting, known weak spots). |
| `SIT-FLOW.md` | What starts and how it flows in SIT, file by file: build, portal start-up, opening the page, and one API request end to end. |
| `CODE-FLOW.md` | **Start here.** The complete code flow: startup, a UI request, an API request, every file and function, mermaid diagrams, and things worth knowing. |

---

## Files grouped by responsibility

### Security — files that protect the dashboard

All four security files now live in `security/`.

| File | Role |
|------|------|
| `security/environment.ts` | **Layer 1 — Startup guard.** Checks the server hostname at startup. If not on the allowed list, the whole module is disabled and no routes are registered. Runs once, not per-request. |
| `security/access.ts` | **Layer 2 + 3 — Per-request guard.** `apiGuard` protects API calls. `uiGuard` protects UI pages. Both check the Auth0 session (layer 2) and the allow-list (layer 3). |
| `security/allowed-users.ts` | **The allow-list data.** Who may use the dashboard. Edit this file to add or remove someone. |
| `security/http.ts` | **HTTP security headers.** Sets `X-Content-Type-Options`, `X-Frame-Options`, `Content-Security-Policy`, `Referrer-Policy` on every API response. Also handles request IDs, logging, and error formatting. |
| `operator-dashboard/src/lib/http.ts` | **Frontend 401 handler.** When an API call returns 401, the dashboard automatically redirects the browser to login. |

---

### Configuration — files that control behaviour

| File | Role |
|------|------|
| `settings.ts` | The `ENVIRONMENT` switch (SIT = S3, local = samples) plus S3 bucket, region, prefix. Has safe defaults. |
| `security/allowed-users.ts` | The email allow-list. |
| `security/environment.ts` | The allowed hostname list. |

---

### Storage — files that read reports

| File | Role |
|------|------|
| `reports/repository.ts` | Defines the interface. All storage backends implement this. |
| `reports/s3-repository.ts` | SIT: reads from AWS S3. |
| `reports/local-repository.ts` | Development: reads from local `dev/samples/` files. |

---

### Business logic — files that process data

| File | Role |
|------|------|
| `reports/service.ts` | Decides what to fetch, paginates, filters, assembles API responses. |
| `reports/aggregate.ts` | Computes pass rates, trend charts, top failing/flaky tests, failure cause groups. |
| `reports/run-id.ts` | Encodes/decodes run IDs. Validates branch names and build numbers. |

---

### HTTP layer — files that handle requests and responses

| File | Role |
|------|------|
| `reports/routes.ts` | The 5 API endpoints. Validates inputs, calls the service, sets cache headers. |
| `api.ts` | Creates the Express router, wires storage + service + routes together. |
| `router.ts` | Mounts everything on the host portal app. The entry point for the whole module. |
| `security/http.ts` | Per-request middleware: request ID, logging, security headers, error formatting. |
| `shared/async-handler.ts` | Makes async route errors reach the error handler. |
| `shared/validate.ts` | Parses and validates query string parameters. |
| `shared/errors.ts` | Error types and helpers used across the module. |

---

### Frontend UI — files the user sees

| File | Role |
|------|------|
| `features/reports/RunsPage.tsx` | The main page: summary tiles + runs table. |
| `features/reports/RunDetailPage.tsx` | Detail page for one run: tests, causes, areas. |
| `features/reports/TrendsPage.tsx` | Trends page: charts + most failing/flaky tables. |
| `features/reports/RunFilters.tsx` | Branch/mode dropdowns used on runs and trends pages. |
| `features/reports/StorageBanner.tsx` | Warning shown when S3 is down. |
| `features/reports/TestDetail.tsx` | Right-side panel: full detail for a selected test. |

---

### Frontend data — files that fetch and format data

| File | Role |
|------|------|
| `features/reports/api.ts` | All React Query hooks. One hook per API endpoint. |
| `features/reports/types.ts` | TypeScript types matching the API response shapes. |
| `lib/http.ts` | The `fetch()` wrapper. Handles errors and 401 redirects. |
| `lib/format.ts` | Formats dates, durations, percentages for display. |

---

## Quick reference

| I want to... | Look in... |
|---|---|
| Add someone to the dashboard | `security/allowed-users.ts` |
| Change the S3 bucket or region | `settings.ts` |
| Understand all config options | `docs/CONFIG.md` |
| Understand how S3 access works | `docs/S3-ACCESS.md` |
| Understand how security works | `docs/SECURITY-AND-ENDPOINTS.md` |
| Add a new API endpoint | `reports/routes.ts` + `reports/service.ts` |
| Change the runs list UI | `operator-dashboard/src/features/reports/RunsPage.tsx` |
| Change the run detail UI | `operator-dashboard/src/features/reports/RunDetailPage.tsx` |
| Change the trends UI | `operator-dashboard/src/features/reports/TrendsPage.tsx` |
| Fix a broken API call | `operator-dashboard/src/features/reports/api.ts` |
| Understand the full system | `docs/ARCHITECTURE.md` |
