# The SIT Flow — What Starts and How It Flows, File by File

This is the real path in SIT: from the build, to the portal starting, to a person seeing the runs page. It follows **only the files that run in SIT**. Files that exist but never run there are listed at the end.

Parts that happen **outside this repository** (the portal's own start-up, Auth0 login, the Docker image, the cluster) are marked **(host)** because I can't see their code.

**SIT facts used here:** `ENVIRONMENT` is `"SIT"` so reports come from **S3**. The portal's URL is `https://devportal-sit.paymentus.io`, which is on the allowed-hosts list, so the module switches on.

---

## 1. The whole thing at a glance

```mermaid
flowchart TD
    subgraph BUILD["1. Build and ship (before anything runs)"]
        B1["operator-dashboard: npm run build"] --> B2["build/ folder<br/>index.html + hashed JS and CSS"]
        B2 --> B3["Copied into the portal image<br/>dist/operator/build (host)"]
    end

    subgraph START["2. Portal starts (once)"]
        S1["Portal server boots (host)"] --> S2["calls registerOperator<br/>operator-ms/index.ts then router.ts"]
        S2 --> S3["API and dashboard files mounted<br/>S3 client created, nothing sent yet"]
    end

    subgraph PAGE["3. Someone opens /operator/home"]
        P1["Login check (host Auth0)"] --> P2["uiGuard checks allow-list"]
        P2 --> P3["index.html, JS, CSS served"]
        P3 --> P4["React starts in the browser"]
    end

    subgraph DATA["4. The page asks for data"]
        D1["fetch /developer-portal/api/operator/reports/runs"] --> D2["apiGuard checks allow-list"]
        D2 --> D3["routes.ts then service.ts"]
        D3 --> D4["s3-repository.ts asks S3"]
        D4 --> D5["JSON back, React draws the table"]
    end

    BUILD --> START --> PAGE --> DATA
```

---

## 2. Stage 1: Build and ship (outside the module)

| Step | What happens | Where |
|---|---|---|
| 1 | `npm run build` in `operator-dashboard` runs `tsc --noEmit` then `vite build` | `operator-dashboard/package.json` |
| 2 | Vite writes the `build/` folder: `index.html` plus hashed files under `assets/`. Every URL is prefixed with `/operator/home/` because of `base` in `vite.config.ts` | `operator-dashboard/vite.config.ts` |
| 3 | The `build/` folder is copied into the portal image so that `dist/operator/build/` exists | **(host)**, per the dashboard README (Drone step and Dockerfile) |

The module later looks for exactly that folder: `path.resolve(uiBuildPath, "operator/build")`.

---

## 3. Stage 2: The portal starts (runs once)

The order below is the real order the code runs. Each row is one file.

```mermaid
flowchart TD
    H["Portal's own start-up code (host)<br/>calls registerOperator(app, options)"] --> I["operator-ms/index.ts<br/>re-exports registerOperator from router.ts"]
    I --> R["router.ts<br/>registerOperator starts"]
    R --> L["shared/logger.ts<br/>createLogger: a JSON logger"]
    L --> E{"security/environment.ts<br/>isOperatorEnvironment<br/>is host devportal-sit.paymentus.io?"}
    E -- "no" --> OFF["return false, module stays off"]
    E -- "yes in SIT" --> ST["settings.ts<br/>resolveSettings<br/>ENVIRONMENT = SIT so source = s3<br/>bucket, region, prefix validated"]
    ST --> AU["security/allowed-users.ts<br/>parseAllowedEmails<br/>list becomes a Set"]
    ST -- "invalid" --> ERR["shared/errors.ts ConfigError<br/>logged, module stays off"]
    AU --> M1["router.ts mounts the API<br/>apiGuard from security/access.ts<br/>then createApiRouter from api.ts"]
    M1 --> API["api.ts createApiRouter<br/>runs once, see below"]
    API --> M2["router.ts mounts the dashboard files<br/>noStore, uiGuard, express.static (host helpers)"]
    M2 --> M3["router.ts adds the catch-all<br/>app.get /operator/home/*"]
    M3 --> DONE["log: operator dashboard enabled<br/>return true"]
```

What `api.ts` builds during that step (still start-up, still once):

| Order | File | What it creates |
|---|---|---|
| 1 | `api.ts` | `new S3Client({ region })`. **No network call and no credentials are read yet.** |
| 2 | `reports/s3-repository.ts` | `new S3ReportRepository(client, { bucket, prefix, maxReportBytes }, logger)` |
| 3 | `reports/service.ts` | `new ReportsService(repository)` |
| 4 | `reports/routes.ts` | `createReportsRouter(service, storageInfo)`: the 5 GET routes. It imports `shared/async-handler.ts`, `shared/validate.ts` and `reports/run-id.ts` |
| 5 | `security/http.ts` | The four middlewares are attached to the router in this order: `requestContext`, `securityHeaders`, the `/reports` routes, `notFoundHandler`, `errorHandler` |

After this the module is idle. **Nothing has contacted S3.** A wrong bucket or missing role would only show up on the first request.

---

## 4. Stage 3: Someone opens the dashboard page

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant H as Portal and Auth0 (host)
    participant R as router.ts mounts
    participant UG as security/access.ts uiGuard
    participant ST as express.static

    B->>H: GET /operator/home
    H->>R: request reaches the /operator/home mount
    R->>R: noStore sets Cache-Control no-store (host helper)
    R->>UG: uiGuard(development, allowed, isDocumentRequest)
    alt not signed in and it is a page navigation
        UG-->>B: 302 redirect to /login
        B->>H: Auth0 login (host), then back to /operator/home
    else signed in but email not on the list
        UG-->>B: 403
    else signed in and allowed
        UG->>ST: next()
        ST-->>B: build/index.html
    end
    B->>H: GET /operator/home/assets/index-hash.js and .css
    H->>UG: guarded again for every file
    UG->>ST: allowed
    ST-->>B: JS and CSS with long cache headers (spaCacheHeaders, host)
```

The login screen and the `req.oidc` session come from the portal **(host)**. The module only reads the result.

If someone later opens a deep link such as `/operator/home/trends`, no file exists for it. `express.static` passes it on, and the catch-all in `router.ts` returns `index.html`, so React can show the right page.

---

## 5. Stage 4: React starts in the browser

All of these are in `operator-dashboard/src`:

| Order | File | What happens |
|---|---|---|
| 1 | `index.html` | Browser loads the page and finds `<div id="root">` and one script |
| 2 | `main.tsx` | Creates the React Query client and renders `<RouterProvider>` into `#root` |
| 3 | `App.tsx` | `createRouter()` builds the router with base `/operator/home`. It shows the top bar and footer, and decides which page to show |
| 4 | `features/registry.ts` then `features/reports/index.tsx` | Supply the routes `/`, `/runs/:id`, `/trends` |
| 5 | `features/reports/RunsPage.tsx` | The page for `/` mounts. It calls `useRunFilter`, `useRuns`, `useTrends`, `useBranches`, `useStorageStatus` |

---

## 6. Stage 5: The page asks for data (one API request)

This is what happens for the first call, `GET /developer-portal/api/operator/reports/runs?limit=30&offset=0`.

| Order | File and function | What it does |
|---|---|---|
| 1 | `features/reports/api.ts` `useRuns` | Calls `getJson("/reports/runs", ...)` |
| 2 | `lib/http.ts` `getJson` | `fetch` to the **same domain**, with `credentials: "same-origin"`. The login cookie goes along automatically |
| 3 | `router.ts` mount | The portal sends `/developer-portal/api/operator/*` to the operator mount |
| 4 | `security/access.ts` `apiGuard` | Only GET or HEAD. Signed in? Allowed email? Otherwise 405, 401 or 403 |
| 5 | `security/http.ts` `requestContext` | Gives the request an id, starts a timer, attaches a logger |
| 6 | `security/http.ts` `securityHeaders` | Adds the security headers |
| 7 | `reports/routes.ts` handler for `/runs` | Wrapped by `shared/async-handler.ts`. Reads the query with `readFilter`, `readLimit`, `readOffset` (which use `shared/validate.ts` and `reports/run-id.ts` `isValidBranch`) |
| 8 | `reports/service.ts` `listRuns` | Asks the repository for the list, filters by branch, decides which reports to download |
| 9 | `reports/s3-repository.ts` `listRuns` | `ListObjectsV2` (repeated while S3 says there are more), `parseKey` for each key (`reports/run-id.ts` `encodeRunId`, `isValidRunKey`), sorted with `compareNewestFirst` from `reports/repository.ts` |
| 10 | `reports/s3-repository.ts` `getReport` | One `GetObject` per run on the page, all at once |
| 11 | AWS SDK | Finds credentials (the pod's IAM role, **(outside this repo)**), signs, sends over HTTPS |
| 12 | `reports/repository.ts` `parseReport` | Checks each downloaded file. A bad one becomes `undefined`, which counts as skipped |
| 13 | `reports/aggregate.ts` `passRate` (via `toSummary` in `service.ts`) | Adds the pass rate to each run |
| 14 | `reports/routes.ts` | Sets `Cache-Control: private, max-age=30` and sends the JSON |
| 15 | `security/http.ts` `requestContext` | On finish, writes one log line: method, path, status, duration |
| 16 | Back in the browser: `lib/http.ts` then React Query then `RunsPage.tsx` | The table, tiles and filters are drawn |

If anything throws on the way (a bad parameter, S3 down), `shared/errors.ts` supplies the error type and `security/http.ts` `errorHandler` turns it into the standard JSON error.

The other calls on that page work the same way and end in the same files:

| Call | Service method | Extra files used |
|---|---|---|
| `/reports/trends` | `getTrends` | `aggregate.ts` `buildTrends` |
| `/reports/branches` | `listBranches` | none (listing only) |
| `/reports/status` | `status` | `s3-repository.ts` `ping` (one `ListObjectsV2`, `MaxKeys: 1`) |
| `/reports/runs/:id` (when a run is clicked) | `getRun` | `run-id.ts` `decodeRunId`, `aggregate.ts` `analyzeRun`. **No listing**, just one `GetObject` |

---

## 7. Which backend files run in SIT, and when

| File | When it runs in SIT |
|---|---|
| `index.ts` | Start-up (re-export) |
| `router.ts` | Start-up (mounts everything) |
| `settings.ts` | Start-up |
| `security/environment.ts` | Start-up |
| `security/allowed-users.ts` | Start-up |
| `api.ts` | Start-up (builds the API once) |
| `shared/logger.ts` | Start-up, then on every log line |
| `shared/errors.ts` | Start-up (config errors) and whenever a request fails |
| `security/access.ts` | **Every** page file request and every API request |
| `security/http.ts` | **Every** API request |
| `shared/async-handler.ts` | Every API request |
| `shared/validate.ts` | Every API request with query parameters |
| `reports/routes.ts` | Every API request |
| `reports/run-id.ts` | Every API request that filters, lists or opens a run |
| `reports/service.ts` | Every API request |
| `reports/s3-repository.ts` | Every API request that needs data |
| `reports/repository.ts` | Every report that is read (`parseReport`) and every list (`compareNewestFirst`) |
| `reports/aggregate.ts` | Every request that returns a pass rate, a trend or an analysis |
| `reports/types.ts` | Almost nothing at run time. Its types disappear when the code is compiled. Only the constant `RUN_MODES` is used, by `routes.ts`, to check the `mode` query parameter |

## 8. Files that exist but do not run in SIT

| File | Why |
|---|---|
| `dev/server.ts` | Only started by `npm run dev:operator` on a laptop. Nothing imports it |
| `dev/samples/*.json` | Only read when the source is `local` |
| `reports/local-repository.ts` | Loaded as code because `api.ts` imports it, but **never created**, since the source is `s3` |
| `README.md`, `docs/*` | Documentation only |

---

## 9. Where S3 is actually touched

Only in two places on the whole path: **step 9 and step 10** of the API request in section 6. Start-up creates the client but sends nothing. Serving the page files touches nothing in AWS. See [`S3-FLOW.md`](S3-FLOW.md) for the details of those two calls.
