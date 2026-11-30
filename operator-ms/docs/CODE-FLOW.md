# operator-ms — Complete Code Flow

This document explains how the backend module works from the moment the portal starts until a JSON response leaves the server. It covers every file and every function.

How to read it:

- Sections 1–3 give the overall picture, the file map and the dependency graph.
- Sections 4–6 follow the code in time order: **startup**, then **a UI page request**, then **an API request**.
- Section 7 is the reference. Every file, every function, what it takes, what it returns, who calls it.
- Section 8 walks through each of the 5 endpoints.
- Sections 9–12 cover the data shape, error handling, the dev server, and things worth knowing.

> The code is TypeScript running on **Express 4** (the code comments say so). The only runtime packages used are `express`, `@aws-sdk/client-s3` and Node built-ins (`node:crypto`, `node:fs/promises`, `node:path`).

---

## Table of contents

1. [The big picture](#1-the-big-picture)
2. [File map — every file](#2-file-map--every-file)
3. [Who imports whom](#3-who-imports-whom)
4. [Phase 1 — Startup: `registerOperator`](#4-phase-1--startup-registeroperator)
5. [Phase 2 — A UI page request](#5-phase-2--a-ui-page-request)
6. [Phase 3 — An API request](#6-phase-3--an-api-request)
7. [File-by-file reference](#7-file-by-file-reference)
8. [The 5 endpoints, one by one](#8-the-5-endpoints-one-by-one)
9. [The data: `report.json` and how it is used](#9-the-data-reportjson-and-how-it-is-used)
10. [Error handling flow](#10-error-handling-flow)
11. [The standalone dev server](#11-the-standalone-dev-server)
12. [Things worth knowing](#12-things-worth-knowing)
13. [Glossary](#13-glossary)

---

## 1. The big picture

`operator-ms` is **not a server by itself**. It is a module that the host portal (`developer-portal-ms`) calls once at startup. That call, `registerOperator(app, options)`, attaches two things to the portal's Express app:

1. **A JSON API** at `/developer-portal/api/operator/...`
2. **The built React dashboard** (static files) at `/operator/home/...`

Both are protected by the portal's Auth0 login plus an email allow-list. The API reads Playwright `report.json` files that the Drone pipeline uploaded to S3 and turns them into data the dashboard can draw.

```mermaid
flowchart LR
    subgraph CI["Drone CI pipeline"]
        PW["Playwright e2e run"] --> UP["Uploads report.json"]
    end
    UP --> S3[("AWS S3 bucket<br/>e2e/branch/build/report.json")]

    subgraph HOST["developer-portal-ms (the host)"]
        direction TB
        AUTH["Auth0 login<br/>sets req.oidc"]
        subgraph OPS["operator-ms module"]
            direction TB
            REG["registerOperator<br/>router.ts"]
            UIPATH["/operator/home<br/>static React app"]
            APIPATH["/developer-portal/api/operator<br/>JSON API"]
            REG --> UIPATH
            REG --> APIPATH
        end
        AUTH --> OPS
    end

    APIPATH -- "ListObjectsV2 + GetObject" --> S3
    BROWSER["User's browser"] -- "page requests" --> UIPATH
    BROWSER -- "fetch JSON, same origin,<br/>session cookie" --> APIPATH
```

**Three phases to remember:**

| Phase | When it happens | Entry point |
|---|---|---|
| Startup | Once, when the portal process boots | `registerOperator` in `router.ts` |
| UI request | Every time the browser loads a page or asset under `/operator/home` | `uiGuard` then `express.static` |
| API request | Every time the dashboard calls the JSON API | `apiGuard` then the API router |

---

## 2. File map — every file

```
operator-ms/
├── index.ts                    public entry. Re-exports registerOperator + OPERATOR_UI_PATH
├── router.ts                   STARTUP. registerOperator mounts the API and the dashboard on the host app
├── api.ts                      builds the JSON API router (picks S3 or local storage, wires everything)
├── settings.ts                 reads + validates config (bucket, region, prefix, source) with defaults
├── README.md                   old overview (partly out of date, see section 12)
│
├── security/                   everything that decides who may use this
│   ├── environment.ts          startup check: is this host allowed to run the dashboard at all
│   ├── access.ts               per-request guards: apiGuard + uiGuard (Auth0 session + allow-list)
│   ├── allowed-users.ts        the list of allowed emails + validator
│   └── http.ts                 request id, request log line, security headers, 404 + error responses
│
├── shared/                     small helpers with no business meaning
│   ├── async-handler.ts        lets async route handlers send errors to the error handler (Express 4)
│   ├── errors.ts               HttpError, ConfigError, badRequest, notFound, upstreamUnavailable
│   ├── logger.ts               tiny JSON logger (one JSON object per line)
│   └── validate.ts             reads and validates query-string params
│
├── reports/                    the actual feature: e2e reports
│   ├── types.ts                every TypeScript type (report.json shape + API response shapes)
│   ├── run-id.ts               "branch~build" ids, branch/build validation
│   ├── repository.ts           storage interface, newest-first sorter, report.json validator
│   ├── s3-repository.ts        storage implementation: AWS S3
│   ├── local-repository.ts     storage implementation: local files (development)
│   ├── service.ts              business logic: list runs, one run, trends, branches, status
│   ├── aggregate.ts            number crunching: pass rate, trends, per-run analysis
│   └── routes.ts               HTTP layer: the 5 GET endpoints
│
├── dev/
│   ├── server.ts               standalone API server for local development (port 7575)
│   └── samples/                three sample report.json files (builds 101, 102, 103)
│
└── docs/                       these documents
```

Counting only code: **21 TypeScript files** (`index`, `router`, `api`, `settings`, 4 in `security/`, 4 in `shared/`, 8 in `reports/`, plus `dev/server.ts`).

---

## 3. Who imports whom

An arrow means "imports from". The host portal sits on the far left because `router.ts` is the only file that reaches outside the module.

```mermaid
flowchart LR
    HOST["host: ../../src/portal-ui<br/>isDocumentRequest, noStore, spaCacheHeaders"]

    index["index.ts"] --> router["router.ts"]
    router --> HOST
    router --> access["security/access.ts"]
    router --> allowed["security/allowed-users.ts"]
    router --> environment["security/environment.ts"]
    router --> api["api.ts"]
    router --> settings["settings.ts"]
    router --> errors["shared/errors.ts"]
    router --> logger["shared/logger.ts"]

    api --> s3["reports/s3-repository.ts"]
    api --> local["reports/local-repository.ts"]
    api --> routes["reports/routes.ts"]
    api --> service["reports/service.ts"]
    api --> sechttp["security/http.ts"]
    api --> settings
    api --> logger
    api -. "AWS SDK" .-> AWS["@aws-sdk/client-s3"]

    routes --> asynch["shared/async-handler.ts"]
    routes --> errors
    routes --> validate["shared/validate.ts"]
    routes --> runid["reports/run-id.ts"]
    routes --> service
    routes --> types["reports/types.ts"]

    service --> errors
    service --> aggregate["reports/aggregate.ts"]
    service --> repo["reports/repository.ts"]
    service --> runid
    service --> types

    aggregate --> types
    repo --> types
    runid --> types
    s3 --> errors
    s3 --> logger
    s3 --> repo
    s3 --> runid
    s3 --> types
    local --> logger
    local --> repo
    local --> runid
    local --> types

    settings --> errors
    allowed --> errors
    sechttp --> errors
    sechttp --> logger
    validate --> errors

    dev["dev/server.ts"] --> api
    dev --> settings
    dev --> logger
```

Two design points to notice:

- `security/access.ts` imports **nothing** from this module, only Express types. The portal helper `isDocumentRequest` is handed to `uiGuard` as a function argument by `router.ts`.
- `service.ts` talks to storage only through the `ReportRepository` interface in `repository.ts`. It does not know whether it is reading S3 or local files.

---

## 4. Phase 1 — Startup: `registerOperator`

**File:** `router.ts`. **Function:** `registerOperator(app, options): boolean`.

The host portal calls this once while building its Express app, **before** it registers its own catch-all UI route (the code comment says to call it before the portal's catch-all). It returns `true` if the dashboard was switched on and `false` if it stayed off.

### 4.1 What the host passes in (`OperatorHostOptions`)

| Option | Required | Meaning |
|---|---|---|
| `uiBuildPath` | yes | Folder that contains `operator/build/` (the built React app) |
| `development` | yes | `true` = no Auth0 session needed (local development only). It no longer affects where reports come from |
| `auth0BaseUrl` | no | The portal's own public URL. Its hostname decides whether the dashboard may run |
| `operatorReportSource` | no | **Ignored.** The source is set by the `ENVIRONMENT` constant in `settings.ts`. Still accepted so existing host code compiles |
| `operatorReportBucket` | no | S3 bucket name |
| `operatorReportRegion` | no | AWS region |
| `operatorReportPrefix` | no | S3 key prefix, must end with `/` |
| `allowedEmails` | no | Overrides the built-in allow-list |
| `log` | no | A logger. If missing, a default one is created |

### 4.2 Startup flow

```mermaid
flowchart TD
    A["Host calls registerOperator(app, options)"] --> B["log = options.log or createLogger info"]
    B --> C{"isOperatorEnvironment<br/>(options.auth0BaseUrl)"}
    C -- "host not allowed" --> C1["log.info: not enabled"]
    C1 --> RF["return false<br/>no routes exist, /operator/* is a plain 404"]
    C -- "host allowed" --> D["resolveSettings(options)"]
    D --> E["parseAllowedEmails(allowedEmails or built-in list)"]
    D -- "throws ConfigError" --> ERR
    E -- "throws ConfigError" --> ERR["log.error(message)"]
    ERR --> RF
    E --> F["app.use(API path, apiGuard, createApiRouter)"]
    F --> G["buildDir = uiBuildPath/operator/build"]
    G --> H["app.use(UI path, noStore, uiGuard, express.static)"]
    H --> I["app.get(UI path/*, catch-all handler)"]
    I --> J["log.info: operator dashboard enabled"]
    J --> RT["return true"]
```

### 4.3 The steps in plain words

1. **Make a logger.** Use `options.log` or create one with `createLogger("info", { service: "developer-portal-ms", module: "operator" })`.
2. **Environment check.** `isOperatorEnvironment(options.auth0BaseUrl)`. It pulls the hostname out of the URL and compares it **exactly** to `devportal-sit.paymentus.io`, `localhost` or `127.0.0.1`. Anything else, including a missing or malformed URL, returns `false` and the function exits. Nothing is registered, so every `/operator/*` request is a normal 404 from the portal.
3. **Settings.** `resolveSettings(options)` applies defaults, validates the S3 values, and sets the source from the `ENVIRONMENT` constant. See 7.4.
4. **Allow-list.** `parseAllowedEmails(options.allowedEmails ?? OPERATOR_ALLOWED_EMAILS)` trims, lowercases and de-duplicates into a `Set`. A malformed entry throws.
5. **Config errors do not crash the portal.** Both steps 3 and 4 are inside one `try`. A `ConfigError` is logged and the function returns `false`. Any other kind of error is re-thrown.
6. **Mount the API:**
   `app.use(OPERATOR_API_PATH, apiGuard(development, allowed), createApiRouter(settings, log))`
   Every request to `/developer-portal/api/operator/*` first passes `apiGuard`, then enters the router built by `api.ts`.
7. **Mount the UI files:**
   ```
   app.use(OPERATOR_UI_PATH,
           noStore,                                             // host helper
           uiGuard(development, allowed, isDocumentRequest),    // security/access.ts
           express.static(buildDir, { setHeaders: spaCacheHeaders }))   // host helper for headers
   ```
8. **Mount the catch-all:** `app.get("/operator/home/*", handler)`. The handler decides between "serve the React shell" and "404". See 5.3.
9. **Log and return `true`.**

The two paths are constants: `OPERATOR_UI_PATH = "/operator/home"` (in `router.ts`) and `OPERATOR_API_PATH = "/developer-portal/api/operator"` (in `api.ts`).

### 4.4 What `createApiRouter` builds at startup

`createApiRouter(settings, log)` in `api.ts` runs **once** during step 6 and returns an Express `Router`. This is the moment storage is chosen:

```mermaid
flowchart TD
    A["createApiRouter(settings, log)"] --> B{"settings.source"}
    B -- "s3" --> C["new S3ReportRepository<br/>(new S3Client region, settings.s3, child logger)"]
    B -- "local" --> D["new LocalReportRepository<br/>(settings.localPaths, child logger)"]
    C --> E["new ReportsService(repository)"]
    D --> E
    E --> F["storageInfo = bucket + prefix if s3, else empty"]
    F --> G["router = Router()"]
    G --> H["router.use requestContext(log)"]
    H --> I["router.use securityHeaders"]
    I --> J["router.use /reports createReportsRouter(service, storageInfo)"]
    J --> K["router.use notFoundHandler"]
    K --> L["router.use errorHandler"]
    L --> M["return router"]
```

The order of `router.use(...)` is the order every API request travels through. This is why `requestContext` comes first (it creates the request id the error handler needs) and `errorHandler` comes last (Express error handlers must be registered after the code that can throw).

After startup the module is idle. Nothing runs on a timer, nothing is cached, nothing polls S3.

---

## 5. Phase 2 — A UI page request

Everything under `/operator/home` is a request for the dashboard's files.

### 5.1 The middleware chain

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant X as Express host app
    participant NS as noStore (host helper)
    participant UG as uiGuard (access.ts)
    participant ST as express.static
    participant CA as catch-all app.get

    B->>X: GET /operator/home/
    X->>NS: runs first
    NS->>NS: sets Cache-Control no-store
    NS->>UG: next()
    UG->>UG: accessOf(req, development, allowed)
    alt allowed
        UG->>ST: next()
        ST-->>B: 200 index.html
    else anonymous and page navigation
        UG-->>B: 302 redirect to /login?fromUrl=...
    else anonymous and not a page navigation
        UG-->>B: 401 empty
    else logged in but not on the list
        UG-->>B: 403 plain text
    end
    Note over B,CA: The browser then asks for assets like /operator/home/assets/index-abc123.js
    B->>X: GET /operator/home/assets/index-abc123.js
    X->>UG: same guard runs again for every file
    UG->>ST: allowed, so next()
    ST-->>B: 200 JS file with long cache headers from spaCacheHeaders
    Note over B,CA: A client-side route like /operator/home/runs/xyz has no file on disk
    B->>X: GET /operator/home/runs/xyz
    X->>UG: allowed
    UG->>ST: next()
    ST->>CA: no such file, so next()
    CA-->>B: 200 index.html (React router takes over in the browser)
```

### 5.2 How `uiGuard` decides

`uiGuard` lives in `security/access.ts`. It calls `accessOf` and then reacts:

```mermaid
flowchart TD
    A["Request under /operator/home"] --> B{"development = true?"}
    B -- "yes" --> OK["next(): let it through"]
    B -- "no" --> C{"req.oidc.isAuthenticated()?"}
    C -- "no: anonymous" --> D{"isDocumentRequest(req)?<br/>is this a page navigation"}
    D -- "yes" --> E["302 redirect to<br/>/login?fromUrl=original URL"]
    D -- "no: script, css, image" --> F["401 with empty body"]
    C -- "yes: has a session" --> G{"isAllowedUser(req.oidc.user, allowed)?"}
    G -- "no" --> H["403 text: limited to approved users"]
    G -- "yes" --> OK
```

Why two different answers for anonymous users: if a **script** request were redirected to the login page, the browser would receive HTML where it expected JavaScript and the console would fill with confusing errors. A plain 401 avoids that, and the redirect on the main page request handles the real login.

### 5.3 The catch-all handler (`app.get("/operator/home/*")`)

It only runs when `express.static` did not find a file. It does this:

```mermaid
flowchart TD
    A["Request reached the catch-all"] --> B{"path has a file extension<br/>OR starts with /operator/home/assets/ ?"}
    B -- "yes: a missing file or chunk" --> C["404 empty"]
    B -- "no: looks like a page route" --> D["res.sendFile(buildDir/index.html)"]
```

This is what makes deep links such as `/operator/home/runs/feature%2Fx~101` or `/operator/home/trends` work after a browser refresh: the server hands back the React shell and the React router decides what to show. A missing JS chunk correctly gets a 404 instead of being answered with the HTML shell.

This handler is protected too. The `app.use(OPERATOR_UI_PATH, noStore, uiGuard, static)` registration runs first for every path under `/operator/home`, and `uiGuard` ends the request for anyone not allowed. Only allowed users ever reach the catch-all.

### 5.4 The three helpers imported from the host

`router.ts` has one import from outside the module: `import { isDocumentRequest, noStore, spaCacheHeaders } from "../../src/portal-ui"`. The source of that file is not in this repository, so the descriptions below come from the names and from how the code uses them. **Please confirm them against the real `portal-ui` file on the company laptop.**

| Helper | How this module uses it | Expected behavior |
|---|---|---|
| `isDocumentRequest(req)` | Passed into `uiGuard` as a parameter | `true` for a browser page navigation, `false` for script/style/fetch requests (likely reads the `Sec-Fetch-Dest` header) |
| `noStore` | Express middleware placed before `uiGuard` | Sets `Cache-Control: no-store` |
| `spaCacheHeaders` | `setHeaders` option of `express.static` | Sets cache headers per served file (long cache for hashed assets) |

---

## 6. Phase 3 — An API request

Example used throughout this section: the dashboard opens the runs page and calls

```
GET /developer-portal/api/operator/reports/runs?branch=dev&limit=1
```

### 6.1 The full trace

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant G as apiGuard (access.ts)
    participant RC as requestContext (http.ts)
    participant SH as securityHeaders (http.ts)
    participant RT as routes.ts /runs handler
    participant V as validate.ts
    participant SV as ReportsService
    participant RP as S3ReportRepository
    participant S3 as AWS S3
    participant AG as aggregate.ts

    B->>G: GET .../reports/runs?branch=dev&limit=1
    G->>G: method is GET? ok. accessOf = allowed
    G->>RC: next()
    RC->>RC: pick or create request id, start timer, attach child logger
    RC->>SH: next()
    SH->>SH: set X-Content-Type-Options, X-Frame-Options, Referrer-Policy, CSP, Cache-Control no-store
    SH->>RT: next(), matched /reports then /runs
    RT->>V: readFilter, readLimit, readOffset
    V-->>RT: branch=dev, limit=1, offset=0
    RT->>SV: listRuns(filter, limit 1, offset 0)
    SV->>RP: listRuns()
    RP->>S3: ListObjectsV2 (loops while IsTruncated)
    S3-->>RP: keys + LastModified
    RP->>RP: parseKey each key, build RunRef list, sort newest first
    RP-->>SV: RunRef list
    SV->>SV: keep only branch dev, slice offset..offset+limit
    SV->>RP: getReport(run) for each run on the page, in parallel
    RP->>S3: GetObject e2e/dev/102/report.json
    S3-->>RP: JSON text
    RP->>RP: size check, parseReport
    RP-->>SV: RunReport
    SV->>AG: passRate(totals)
    AG-->>SV: 81.3
    SV-->>RT: RunPage with runs, nextOffset, skipped
    RT->>B: Cache-Control private max-age=30, JSON body
    RC->>RC: on finish, log one line: method, path, status, durationMs
```

### 6.2 The same trace in words

1. **`apiGuard`** (`security/access.ts`): rejects non-GET/HEAD with 405, then calls `accessOf`. Anonymous → 401 JSON, not on the list → 403 JSON. Allowed → continue. In `development` mode everyone is allowed.
2. **`requestContext`** (`security/http.ts`): reuses the incoming `x-request-id` header if it matches `^[A-Za-z0-9-]{8,64}$`, otherwise makes a UUID. Stores `requestId` and a child logger on `res.locals`, echoes the id in the response header, and registers a `finish` listener that writes one log line when the response ends.
3. **`securityHeaders`** (`security/http.ts`): sets the five response headers. The route can later override `Cache-Control`.
4. **Routing:** `router.use("/reports", createReportsRouter(...))` strips `/reports`, and the inner router matches `/runs`.
5. **The route handler** (`reports/routes.ts`): wrapped in `asyncHandler`. It calls `readFilter`, `readLimit`, `readOffset` (all use `shared/validate.ts`). Bad input throws a 400 `HttpError`.
6. **`ReportsService.listRuns`** (`reports/service.ts`): see 8.1 for the details.
7. **Repository** reads storage. For S3 this is `ListObjectsV2` for the listing and `GetObject` for each report on the page.
8. **Back up the chain:** the handler sets `Cache-Control` and calls `res.json(page)`. The `finish` listener logs the line.

### 6.3 What the middleware order looks like for any API request

```mermaid
flowchart LR
    R["Request"] --> G["apiGuard<br/>405 / 401 / 403"]
    G --> RC["requestContext"]
    RC --> SH["securityHeaders"]
    SH --> RTE{"matches /reports/...?"}
    RTE -- "yes" --> H["route handler"]
    RTE -- "no" --> NF["notFoundHandler<br/>throws 404"]
    H -- "throws" --> EH["errorHandler"]
    NF --> EH
    H -- "ok" --> RES["JSON response"]
    EH --> RES2["JSON error response"]
```

---

## 7. File-by-file reference

Every file, every function. "Called by" lists the real callers in this module.

### 7.1 `index.ts` — the public door

| Export | What it is |
|---|---|
| `registerOperator` | Re-exported from `router.ts` |
| `OPERATOR_UI_PATH` | Re-exported from `router.ts` (`"/operator/home"`) |
| `OperatorHostOptions` (type) | Re-exported from `router.ts` |

The host is meant to import only from this file. Nothing else here has logic.

---

### 7.2 `router.ts` — startup wiring

| Item | Details |
|---|---|
| `OPERATOR_UI_PATH` | Constant `"/operator/home"` |
| `OperatorHostOptions` | Interface extending `OperatorSettingsInput` with `auth0BaseUrl`, `uiBuildPath`, `development`, `allowedEmails`, `log` |
| `registerOperator(app, options)` | Described fully in section 4. Returns `boolean` |

**Calls:** `createLogger`, `isOperatorEnvironment`, `resolveSettings`, `parseAllowedEmails`, `apiGuard`, `createApiRouter`, `noStore`, `uiGuard`, `express.static`, `spaCacheHeaders`, `path.resolve`, `path.extname`, `res.sendFile`.
**Called by:** the host portal (through `index.ts`).

---

### 7.3 `api.ts` — builds the JSON API

| Item | Details |
|---|---|
| `OPERATOR_API_PATH` | Constant `"/developer-portal/api/operator"`. Also used by `router.ts` and `dev/server.ts`. The dashboard's `API_BASE` must match it |
| `createApiRouter(settings, log): Router` | Picks the repository from `settings.source`, builds `ReportsService`, builds `storageInfo`, assembles the middleware chain (see 4.4) |

This router has **no access control**. `router.ts` adds `apiGuard` in front of it. `dev/server.ts` mounts it with no guard at all.

---

### 7.4 `settings.ts` — configuration

| Item | Details |
|---|---|
| `ENVIRONMENT` | **The one switch.** `"SIT"` (default) reads the real S3 bucket, `"local"` reads the sample files. Change it to `"local"` to test locally and change it back before committing |
| `ReportSourceKind` | `"local" \| "s3"` |
| `OperatorSettings` | `{ source, s3: { bucket, region, prefix, maxReportBytes }, localPaths }` |
| `OperatorSettingsInput` | Optional `operatorReportBucket`, `operatorReportRegion`, `operatorReportPrefix`. It also still has `operatorReportSource`, which is **ignored** and kept only so an options object the host already builds still compiles |
| `DEFAULT_BUCKET` | `"paymentus-web-sdk-e2e-reports"` |
| `DEFAULT_REGION` | `"us-west-2"` |
| `DEFAULT_PREFIX` | `"e2e/"` |
| `BUCKET_PATTERN`, `REGION_PATTERN`, `PREFIX_PATTERN` | Regexes used for validation |
| `resolveSettings(input)` | The one function. Steps below |

`resolveSettings` steps:

```mermaid
flowchart TD
    A["resolveSettings(input)"] --> B["clean(): trim, blank string counts as not set"]
    B --> C["bucket, region, prefix = given value or default"]
    C --> D["validate each against its regex<br/>(even when ENVIRONMENT is local)"]
    D --> E{"any problems?"}
    E -- "yes" --> F["throw ConfigError listing ALL problems at once"]
    E -- "no" --> G{"ENVIRONMENT is SIT?"}
    G -- "yes" --> H["source = s3"]
    G -- "no" --> I["source = local"]
    H --> J["return source, s3 settings with maxReportBytes 10 MB,<br/>localPaths = dev/samples next to settings.ts"]
    I --> J
```

- **Choosing the source is one line:** `ENVIRONMENT === "SIT" ? "s3" : "local"`. There is no per-request or per-option logic.
- The S3 values are validated even when `ENVIRONMENT` is `"local"`, so a typo is caught early.
- `localPaths` uses `__dirname`, so it points at the `dev/samples` folder that sits next to the compiled `settings` file.
- The error text mentions `--operator-report-*` style flags. That suggests the host maps command-line options onto the `operatorReport*` fields. That mapping is host code and is not visible here.
- `ENVIRONMENT` is a constant in the source, not an environment variable. Changing it means editing the file and restarting.

---

### 7.5 `security/environment.ts` — "may this host run the dashboard?"

| Item | Details |
|---|---|
| `OPERATOR_ALLOWED_HOSTS` | `["devportal-sit.paymentus.io", "localhost", "127.0.0.1"]` (private constant) |
| `hostnameOf(url)` | Private. Trims, parses with `new URL`, returns the lowercase hostname or `undefined` for empty or malformed values |
| `isOperatorEnvironment(auth0BaseUrl)` | Exported. `true` only if the hostname exactly matches an entry in the list |

Exact match only: `sub.devportal-sit.paymentus.io`, `devportal-sit.paymentus.io.evil.com` and `https://devportal-sit.paymentus.io@evil.com` all fail (the last one parses to hostname `evil.com`).
**Called by:** `registerOperator`, once at startup.

---

### 7.6 `security/access.ts` — per-request guards

| Item | Details |
|---|---|
| `ALLOWED_METHODS` | `["GET", "HEAD"]` |
| `COMPANY_DOMAIN` | `"@paymentus.com"` |
| `isAllowedUser(user, allowed)` | Private. `false` unless `email_verified === true` and `email` is a string. Then lowercases + trims the email and requires it to end with `@paymentus.com` **and** be in the `allowed` set |
| `accessOf(req, development, allowed)` | Private. Returns `"allowed"`, `"anonymous"` or `"forbidden"`. Development → always allowed. No `req.oidc` or `isAuthenticated()` false → anonymous. Otherwise runs `isAllowedUser` on `req.oidc.user` |
| `apiError(res, status, code, message)` | Private. Sends `{ error: { code, message } }` |
| `apiGuard(development, allowed)` | Exported. Returns the API middleware |
| `uiGuard(development, allowed, isDocumentRequest)` | Exported. Returns the UI middleware |

`req.oidc` is added by the **portal's** Auth0 middleware, not by this module, which only reads it. The `req.oidc.isAuthenticated()` / `req.oidc.user` shape looks like the `express-openid-connect` library, but that library lives in the host and is not visible here.

`apiGuard` responses:

| Situation | Response |
|---|---|
| Method not GET/HEAD | 405 `METHOD_NOT_ALLOWED`, header `Allow: GET, HEAD` |
| Anonymous | 401 `LOGIN_REQUIRED` |
| Logged in, not allowed | 403 `FORBIDDEN` |
| Allowed | `next()` |

`uiGuard` responses are in 5.2. Note these errors are produced **before** `requestContext` runs (see section 12).

---

### 7.7 `security/allowed-users.ts` — the allow-list

| Item | Details |
|---|---|
| `OPERATOR_ALLOWED_EMAILS` | Frozen array of 4 `@paymentus.com` addresses. **This is the file to edit to add or remove a person** |
| `EMAIL_PATTERN` | Private. Simple "has one @ and a dotted domain" check |
| `parseAllowedEmails(emails)` | Trims, lowercases, de-duplicates into a `Set`. Throws `ConfigError` if any entry is not an email, rather than silently skipping it |

The rules at the top of the file (lowercase, sorted A–Z, no duplicates) are conventions now. The tests that enforced them were deleted.
**Called by:** `registerOperator`.

---

### 7.8 `security/http.ts` — request plumbing and security headers

| Function | Details |
|---|---|
| `requestContext(log)` | Middleware factory. Request id (reuse valid `x-request-id` or `randomUUID()`), `res.locals.requestId`, `res.locals.log` (child logger), response header `x-request-id`, and a `finish` listener that logs `method`, `path` (query string removed), `status`, `durationMs` |
| `securityHeaders` | Middleware. Sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Cache-Control: no-store` |
| `notFoundHandler` | Middleware. Throws `notFound("No route for METHOD path")` so the error handler formats it |
| `errorHandler` | 4-argument Express error handler. See section 10 |

Constants: `REQUEST_ID_HEADER = "x-request-id"`, `REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/`.
**Called by:** `api.ts` (all four) in the order shown in 4.4.

---

### 7.9 `shared/async-handler.ts`

| Function | Details |
|---|---|
| `asyncHandler(handler)` | Wraps an `async (req, res, next)` handler. If the returned promise rejects, calls `next(error)`. Express 4 does not do this by itself, so without it a thrown error would leave the request hanging |

**Called by:** every route in `reports/routes.ts`.

---

### 7.10 `shared/errors.ts`

| Item | Details |
|---|---|
| `HttpError` | `extends Error`. Fields: `status`, `code`, `message`, `headers` (default `{}`), optional `reason` (short diagnostic like `AccessDenied`, never sent in normal responses) |
| `badRequest(message)` | `HttpError(400, "BAD_REQUEST", message)` |
| `notFound(message)` | `HttpError(404, "NOT_FOUND", message)` |
| `upstreamUnavailable(message, retryAfterSeconds, reason?)` | `HttpError(503, "UPSTREAM_UNAVAILABLE", ...)` with a `Retry-After` header |
| `ConfigError` | `extends Error`. Thrown for invalid settings or email list at startup |

---

### 7.11 `shared/logger.ts`

| Item | Details |
|---|---|
| `Logger` (interface) | `debug`, `info`, `warn`, `error` (message + optional fields) and `child(bindings)` |
| `createLogger(level = "info", bindings = {}, sink = stdout)` | Returns a logger. A line is written only if its level is at or above the threshold. Each line is `JSON.stringify({ time, level, message, ...bindings, ...fields })` |
| `serializeFields` | Private. Turns `Error` values into `{ name, message, stack }` so they survive `JSON.stringify` |
| `SEVERITY` | Private map: debug 10, info 20, warn 30, error 40 |

`child(extra)` returns a new logger with merged bindings. That is how `{ requestId }` and `{ component: "s3-reports" }` end up on log lines.

---

### 7.12 `shared/validate.ts`

| Function | Details |
|---|---|
| `readParam(query, name)` | Private. Returns the string value, `undefined` if missing or empty, and throws 400 if the value is not a plain string (for example `?a=1&a=2` or `?a[x]=y`) |
| `optionalString(query, name, pattern, maxLength)` | Optional string that must match the regex and length, otherwise 400 |
| `optionalEnum(query, name, allowed)` | Optional value that must be one of the allowed strings |
| `intInRange(query, name, { min, max, fallback })` | Whole number (`/^\d{1,6}$/`) inside `[min, max]`, or `fallback` when absent |

---

### 7.13 `reports/types.ts` — all the types

No functions except one constant: `RUN_MODES = ["mock", "real"]`. Types fall into three groups.

**A. The shape of `report.json`** (written by the Playwright reporter): `RunMode`, `TestStatus`, `FailureCategory`, `AttemptEntry`, `FailureEntry`, `AreaEntry`, `TestEntry`, `ReportMeta`, `ReportTotals`, `RunReport`.

**B. Identifying a run:** `RunKey { branch, build }` and `RunRef` (a `RunKey` plus `id` and `storedAt`).

**C. API responses:** `RunSummary`, `RunPage`, `TestRow`, `CauseGroup`, `RunCounts`, `RunAnalysis`, `RunDetail`, `TrendPoint`, `TestHistoryEntry`, `TrendStats`, `Trends`, `StorageStatus`, `BranchSummary`.

The dashboard has its own hand-copied version in `operator-dashboard/src/features/reports/types.ts`. The two must be kept in sync by hand.

---

### 7.14 `reports/run-id.ts` — ids and validation

| Item | Details |
|---|---|
| `BRANCH_PATTERN` | `^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9._-]+)*$`. Starts alphanumeric, slashes allowed between segments, no empty segments, no leading/trailing slash |
| `BRANCH_MAX_LENGTH` | 200 |
| `BUILD_PATTERN` | `^\d{1,15}$` |
| `isValidBranch(branch)` | Length ≤ 200 and matches the pattern |
| `isValidRunKey({ branch, build })` | Valid branch and valid build |
| `encodeRunId({ branch, build })` | Returns `` `${branch}~${build}` `` |
| `decodeRunId(id)` | Splits at the **last** `~`. Returns a `RunKey` or `undefined` if the tilde is missing or first, or either part is invalid |

Why `~` is a safe separator: the branch pattern allows only letters, digits, `.`, `_`, `-` and `/`, and builds are digits, so neither can contain `~`.

This validation protects S3: the decoded key is used to build an S3 object path, and the pattern blocks `..`, leading slashes and anything else that could escape the prefix.
**Called by:** `service.getRun` (`decodeRunId`), `routes.readFilter` (`isValidBranch`), both repositories (`encodeRunId`, `isValidRunKey`, `isValidBranch`).

---

### 7.15 `reports/repository.ts` — the storage contract

| Item | Details |
|---|---|
| `ReportRepository` (interface) | `name: string`; `listRuns(): Promise<readonly RunRef[]>` (newest first, listing only); `getReport(key): Promise<RunReport \| undefined>` (undefined for missing or unreadable, throws only if storage itself is down); `ping(): Promise<void>` |
| `compareNewestFirst(a, b)` | Sort comparator. Larger `storedAt` first, ties broken by `id` for a stable order |
| `parseReport(text)` | Validates and parses one `report.json` string. See flow below |

```mermaid
flowchart TD
    A["parseReport(text)"] --> B{"JSON.parse ok?"}
    B -- "no" --> X["return undefined"]
    B -- "yes" --> C{"is an object with<br/>object meta and object totals?"}
    C -- "no" --> X
    C -- "yes" --> D{"meta.finishedAt is a string<br/>and a valid date?"}
    D -- "no" --> X
    D -- "yes" --> E{"total, passed, failed, skipped, flaky<br/>all finite numbers >= 0?"}
    E -- "no" --> X
    E -- "yes" --> F["return the report with<br/>areas, failures, flaky defaulted to empty arrays<br/>when missing or not arrays"]
```

`tests` is left as is (optional). This validation is why one bad upload cannot break every page: bad files turn into `undefined`, which the service counts as "skipped".

---

### 7.16 `reports/s3-repository.ts` — S3 storage

Class `S3ReportRepository implements ReportRepository`, `name = "s3"`. Constructed with an `S3Client`, options `{ bucket, prefix, maxReportBytes }` and a logger.

S3 layout it expects: `<prefix><branch>/<build>/report.json`, for example `e2e/feature/my-branch/42/report.json`.

| Member | Details |
|---|---|
| `REPORT_FILE` | `"report.json"` |
| `storageUnavailable(error)` | Private helper. Turns any S3 error into a 503 `HttpError`. `reason` is the error's `name` only if it looks like a plain identifier (`^[A-Za-z0-9_.-]{1,64}$`), else `"Error"`. No message text, ARN or secret is exposed |
| `listRuns()` | Lists all keys under the prefix, parses them, sorts newest first. Flow below |
| `getReport(key)` | Reads and parses one report. Flow below |
| `ping()` | One `ListObjectsV2` with `MaxKeys: 1`. Proves credentials, bucket and prefix work. Failure → 503 with `reason` |
| `parseKey(objectKey)` (private) | Turns an S3 key back into a `RunKey` |

**`listRuns` flow:**

```mermaid
flowchart TD
    A["listRuns()"] --> B["token = undefined, runs = empty"]
    B --> C["ListObjectsV2(bucket, prefix, ContinuationToken = token)"]
    C --> D["for each object in Contents"]
    D --> E{"parseKey(Key) gives a valid RunKey<br/>and LastModified exists?"}
    E -- "yes" --> F["push RunRef: branch, build, id = encodeRunId,<br/>storedAt = LastModified time"]
    E -- "no, but key ends with /report.json" --> G["ignored += 1"]
    E -- "no, other file" --> H["skip silently"]
    F --> I{"page.IsTruncated?"}
    G --> I
    H --> I
    I -- "yes" --> J["token = NextContinuationToken"] --> C
    I -- "no" --> K{"ignored > 0?"}
    K -- "yes" --> L["log.warn count"] --> M
    K -- "no" --> M["sort by compareNewestFirst, return"]
    C -- "S3 throws" --> N["log.warn, throw storageUnavailable"]
```

S3 returns at most 1000 keys per call, which is why it loops. **The order is by S3 upload time (`LastModified`), not by the report's own `finishedAt`.**

**`parseKey` example:**
`e2e/feature/my-branch/42/report.json` → strip prefix `e2e/` and suffix `/report.json` → `feature/my-branch/42` → split at the last `/` → `{ branch: "feature/my-branch", build: "42" }`, accepted only if `isValidRunKey`.

**`getReport` flow:**

```mermaid
flowchart TD
    A["getReport(key)"] --> B{"isValidRunKey(key)?"}
    B -- "no" --> U["return undefined, S3 never called"]
    B -- "yes" --> C["objectKey = prefix + branch + / + build + /report.json"]
    C --> D["GetObject"]
    D -- "throws NoSuchKey or HTTP 404" --> U
    D -- "throws anything else" --> E["log.warn, throw storageUnavailable (503)"]
    D -- "ok" --> F{"ContentLength > maxReportBytes (10 MB)?"}
    F -- "yes" --> G["log.warn, destroy the stream"] --> U
    F -- "no" --> H["read body as UTF-8 text"]
    H --> I["parseReport(text)"]
    I -- "undefined" --> J["log.warn unreadable"] --> U
    I -- "report" --> R["return the report"]
```

Credentials are never in code. `api.ts` creates `new S3Client({ region })` and the AWS SDK finds credentials by its default chain (IRSA role in the cluster, `AWS_PROFILE` locally). See `S3-ACCESS.md`.

---

### 7.17 `reports/local-repository.ts` — local files (development)

Class `LocalReportRepository implements ReportRepository`, `name = "local"`. Constructed with a list of paths (files or folders) and a logger.

| Member | Details |
|---|---|
| `LOCAL_BRANCH` | `"local"` (private constant) |
| `listRuns()` | `buildIndex()`, take the refs, sort newest first |
| `getReport(key)` | `buildIndex()`, look up `encodeRunId(key)`, return its report |
| `ping()` | Does nothing, always reachable |
| `buildIndex()` (private) | Reads **every file every time** (no caching). For each file: `read` → `keyOf` → `encodeRunId`. Duplicate ids are skipped with a warning. `storedAt = Date.parse(meta.finishedAt)` |
| `keyOf(report)` (private) | `branch = meta.branch` if valid, else `"local"`. `build = meta.buildNumber` if 1–15 digits, else `String(Date.parse(meta.finishedAt))` |
| `expand()` (private) | For each configured path: a folder → its `*.json` files sorted by name, a file → itself, a missing path → ignored |
| `read(file)` (private) | `fs.readFile` + `parseReport`. Logs and returns `undefined` on failure |

Safety property: a request can only ever return a file that `expand()` found under the configured paths. The request key is only a lookup into the index; it is never turned into a file path.

---

### 7.18 `reports/service.ts` — business logic

Class `ReportsService`, constructed with one `ReportRepository`. No HTTP in here.

Exports: `RunFilter { branch?, mode?, status? }` and `ReportsService`. Private helper: `toSummary(id, report)`.

| Method | Purpose |
|---|---|
| `listRuns(filter, { limit, offset })` | One page of run summaries |
| `getRun(id)` | Full detail of one run |
| `getTrends(filter, limit)` | Chart points + most failing/flaky tests |
| `listBranches()` | All branches with run counts |
| `status()` | Is storage reachable (never throws) |

Details for each are in section 8.

---

### 7.19 `reports/aggregate.ts` — the number crunching

| Function | Purpose |
|---|---|
| `passRate(totals)` | `ran = total - skipped`. If `ran` is 0 return 100, else `round(passed / ran * 1000) / 10` (one decimal) |
| `buildTrends(runs)` | Builds chart points (sorted oldest → newest), per-test failure/flake counts, the top 10 of each, and summary stats |
| `trendStats(points)` (private) | `runs`, average pass rate, average duration, `latest` (last point). Empty input → `{ runs: 0, avgPassRate: 100, avgDurationMs: 0, latest: null }` |
| `analyzeRun(report)` | Everything the run detail page shows |
| `buildTestRows(report)` (private) | Merges `tests[]` with `failures[]` into `TestRow[]`. Falls back to `failures[]` + `flaky[]` for old reports without `tests[]` |
| `buildCauseGroups(failures)` (private) | Groups failures by their `cause`, largest group first |
| `STATUS_ORDER` (private) | `failed 0, flaky 1, passed 2, skipped 3` |
| `IdentifiedReport` (type) | `{ id, report }`, the input shape of `buildTrends` |

`buildTrends` flow:

```mermaid
flowchart TD
    A["buildTrends(runs)"] --> B["map each run to a TrendPoint<br/>id, finishedAt, branch, buildNumber, passRate, failed, flaky, durationMs"]
    B --> C["sort points by finishedAt, oldest first"]
    A --> D["testHistory = empty Map keyed by area + NUL + title"]
    D --> E{"report has tests[] ?"}
    E -- "yes (current format)" --> F["for each test: runs += 1,<br/>failures += 1 if failed, flakes += 1 if flaky"]
    E -- "no (old format)" --> G["for each failure: runs += 1, failures += 1<br/>for each flaky title: runs += 1, flakes += 1"]
    F --> H["mostFailing = entries with failures > 0,<br/>sort by failures desc then title, take 10"]
    G --> H
    F --> I["mostFlaky = entries with flakes > 0,<br/>sort by flakes desc then title, take 10"]
    G --> I
    C --> J["stats = trendStats(points)"]
    H --> K["return points, stats, mostFailing, mostFlaky"]
    I --> K
    J --> K
```

`analyzeRun` flow:

```mermaid
flowchart TD
    A["analyzeRun(report)"] --> B["buildTestRows(report)"]
    B --> C["sort by STATUS_ORDER<br/>(stable: same status keeps reporter order)"]
    A --> D["counts: one bucket per test status"]
    D --> E["plus: count failures whose category is<br/>environment or regression"]
    A --> F["causes = buildCauseGroups(report.failures)"]
    A --> G["areas = copy of report.areas<br/>sorted by failed desc then name"]
    C --> R["return tests, counts, causes, areas"]
    E --> R
    F --> R
    G --> R
```

`buildTestRows` detail: failures are indexed by `file::title`. For each entry in `tests[]` the row key is the same `file::title` and the matching failure (if any) is attached. If a future reporter sends a status this code does not know, the row becomes `failed` when a failure exists for it, otherwise `skipped`.

---

### 7.20 `reports/routes.ts` — the HTTP layer

| Item | Details |
|---|---|
| `DEFAULT_LIMIT` / `MAX_LIMIT` | 30 / 100 |
| `LISTING_CACHE_CONTROL` | `"private, max-age=30"` |
| `REPORT_CACHE_CONTROL` | `"private, max-age=86400, immutable"` (a finished run never changes) |
| `readFilter(query)` | `branch`: string of printable ASCII, max 200, then `isValidBranch`. `mode`: one of `mock`/`real`. `status`: lowercase letters, max 20 |
| `readLimit(query)` | `limit`, 1–100, default 30 |
| `readOffset(query)` | `offset`, 0–10000, default 0 |
| `createReportsRouter(service, storageInfo)` | Builds the router with the 5 GET routes (section 8) |

The routes contain no business logic. Each one validates, calls one service method, sets a `Cache-Control` header (except `/status`) and sends JSON.

---

### 7.21 `dev/server.ts` and `dev/samples/`

See section 11.

### 7.22 `README.md` and `docs/`

`README.md` is the older overview and is partly out of date (section 12). `docs/` holds `ARCHITECTURE.md`, `CONFIG.md`, `FILES.md`, `S3-ACCESS.md`, `SECURITY-AND-ENDPOINTS.md`, `UI-GUARD.md` and this file.

---

## 8. The 5 endpoints, one by one

All paths below are relative to `/developer-portal/api/operator/reports`. All are GET.

| Endpoint | Handler | Service method | Cache-Control |
|---|---|---|---|
| `/runs` | `routes.ts` | `listRuns` | `private, max-age=30` |
| `/runs/:id` | `routes.ts` | `getRun` | `private, max-age=86400, immutable` |
| `/trends` | `routes.ts` | `getTrends` | `private, max-age=30` |
| `/branches` | `routes.ts` | `listBranches` | `private, max-age=30` |
| `/status` | `routes.ts` | `status` | none set (keeps `no-store` from `securityHeaders`) |

### 8.1 `GET /runs` — a page of runs

Query: `branch`, `mode`, `status`, `limit` (1–100, default 30), `offset` (0–10000, default 0).

```mermaid
flowchart TD
    A["listRuns(filter, limit, offset)"] --> B["runs = repository.listRuns()<br/>(listing only, newest first)"]
    B --> C{"filter.branch set?"}
    C -- "yes" --> D["keep only runs on that branch"]
    C -- "no" --> E
    D --> E{"filter.mode or filter.status set?<br/>(needsBodyFilter)"}
    E -- "no" --> F["runsToFetch = runs.slice(offset, offset + limit)<br/>only this page"]
    E -- "yes" --> G["runsToFetch = ALL runs<br/>mode and status live inside the report body"]
    F --> H["bodies = Promise.all(getReport for each)"]
    G --> H
    H --> I["for each body"]
    I --> J{"body is undefined?"}
    J -- "yes" --> K["skipped += 1"]
    J -- "no" --> L{"mode or status filter fails?"}
    L -- "yes" --> M["drop it"]
    L -- "no" --> N["add to matched"]
    K --> O
    M --> O
    N --> O["after the loop"]
    O --> P{"needsBodyFilter?"}
    P -- "yes" --> Q["page = matched.slice(offset, offset + limit)<br/>total = matched.length"]
    P -- "no" --> R["page = matched<br/>total = runs.length"]
    Q --> S["nextOffset = offset + limit if that is below total, else null"]
    R --> S
    S --> T["return runs (toSummary each), nextOffset, skipped"]
```

**Response (`RunPage`):**

```json
{
  "runs": [
    {
      "id": "dev~102",
      "meta": { "finishedAt": "...", "status": "failed", "branch": "dev", "buildNumber": "102", "mode": "mock", "durationMs": 103200, "...": "..." },
      "totals": { "total": 16, "passed": 13, "failed": 3, "skipped": 0, "flaky": 1 },
      "passRate": 81.3
    }
  ],
  "nextOffset": 1,
  "skipped": 0
}
```

The client passes `nextOffset` back as `?offset=` to get the next page; `null` means there are no more.

### 8.2 `GET /runs/:id` — one run in full

```mermaid
flowchart TD
    A["getRun(id)"] --> B["decodeRunId(id)"]
    B -- "undefined" --> C["throw 400 Run id is not valid"]
    B -- "RunKey" --> D["repository.getReport(key)"]
    D -- "undefined" --> E["throw 404 Run not found"]
    D -- "report" --> F["return report fields<br/>+ id + passRate + analysis = analyzeRun(report)"]
```

The id arrives URL-encoded (`feature%2Fx~101`); Express decodes route params, so `req.params.id` is `feature/x~101`. The response contains every field of the original report **plus** `id`, `passRate` and `analysis`.

### 8.3 `GET /trends` — chart data

Query: `branch`, `mode`, `status`, `limit` (1–100, default 30).

```mermaid
flowchart TD
    A["getTrends(filter, limit)"] --> B["runs = repository.listRuns()"]
    B --> C{"branch filter?"} -- "yes" --> D["keep that branch"]
    C -- "no" --> E
    D --> E["page = first `limit` runs (newest)"]
    E --> F["fetch all their bodies in parallel"]
    F --> G["skip unreadable ones (count them)"]
    G --> H["drop bodies that fail the mode or status filter"]
    H --> I["buildTrends(remaining)"]
    I --> J["return points, stats, mostFailing, mostFlaky, skipped"]
```

Note: the mode/status filter is applied **after** taking the newest `limit` runs. See section 12.

### 8.4 `GET /branches` — branch list

`listBranches()` reads only the listing. It walks the newest-first list and keeps a `Map` from branch name to `{ branch, runs, latestStoredAt }`. The first run seen for a branch is its newest, and `runs` is incremented for every further run. The map is returned in insertion order, so branches are ordered by most recent activity. The dashboard's branch dropdown uses this.

```json
{ "branches": [ { "branch": "feature/PSDK-917-...", "runs": 1, "latestStoredAt": "..." },
                { "branch": "dev", "runs": 2, "latestStoredAt": "..." } ] }
```

### 8.5 `GET /status` — is storage reachable

`status()` calls `repository.ping()` inside a `try`. It **never throws**:

| Outcome | Result |
|---|---|
| ping succeeds | `{ source, reachable: true }` |
| ping throws an `HttpError` with a `reason` | `{ source, reachable: false, reason }` (for example `AccessDenied`) |
| ping throws anything else | `{ source, reachable: false, reason: "Unavailable" }` |

The route then merges in `storageInfo`: `{ ...storageInfo, ...status }`, so with S3 the response also contains `bucket` and `prefix`. The dashboard's warning banner reads this.

---

## 9. The data: `report.json` and how it is used

The Playwright reporter (in another repository) writes this file. Fields that this code reads:

| Field | Used by | For |
|---|---|---|
| `meta.finishedAt` | `parseReport` (must be a valid date), `buildTrends` (sort), `LocalReportRepository` | ordering, validation |
| `meta.branch`, `meta.buildNumber` | `LocalReportRepository.keyOf`, `TrendPoint` | run key for local files, chart labels |
| `meta.mode` | `listRuns`, `getTrends` | `mode` filter |
| `meta.status` | `listRuns`, `getTrends` | `status` filter |
| `meta.durationMs` | `buildTrends` | duration chart and average |
| `meta.commit`, `meta.buildLink`, `environment`, `hostPage`, `cluster`, `tla` | passed through | shown by the dashboard |
| `totals.{total,passed,failed,skipped,flaky}` | `parseReport` (must be numbers ≥ 0), `passRate`, `buildTrends` | pass rate, counts |
| `areas[]` | `analyzeRun` | Areas tab (sorted by failures) |
| `failures[]` | `buildTestRows`, `buildCauseGroups`, `buildTrends` (old format) | failure details, cause groups |
| `flaky[]` | `buildTestRows`, `buildTrends` (old format) | old-format flaky titles |
| `tests[]` (optional) | `buildTestRows`, `buildTrends` | the full per-test list (new format) |

`areas`, `failures` and `flaky` default to `[]` when missing, so the rest of the code never checks for `undefined` on them. `tests` stays optional, which is why `aggregate.ts` has an "old format" branch.

**S3 key layout:** `<prefix><branch>/<build>/report.json`. With the defaults: `e2e/dev/102/report.json`.

**How an S3 key becomes a run id and back:**

```mermaid
flowchart LR
    K["S3 key<br/>e2e/feature/x/42/report.json"] -- "parseKey" --> RK["RunKey<br/>branch feature/x, build 42"]
    RK -- "encodeRunId" --> ID["run id<br/>feature/x~42"]
    ID -- "decodeRunId" --> RK
    RK -- "getReport builds" --> K
```

---

## 10. Error handling flow

Every failure inside the API router ends up in `errorHandler`, which always answers with the same envelope:

```json
{ "error": { "code": "BAD_REQUEST", "message": "\"limit\" must be between 1 and 100", "requestId": "..." } }
```

```mermaid
flowchart TD
    A["Something throws or calls next(error)"] --> B["errorHandler(error, req, res)"]
    B --> C{"error instanceof HttpError?"}
    C -- "yes" --> D["if status >= 500: log.warn"]
    D --> E["copy error.headers onto the response (e.g. Retry-After)"]
    E --> F["respond error.status with its code and message"]
    C -- "no" --> G{"error.status is a number from 400 to 499?<br/>(Express itself rejected the request)"}
    G -- "yes" --> H["respond that status with<br/>BAD_REQUEST / Invalid request"]
    G -- "no" --> I["log.error with full error"]
    I --> J["respond 500 INTERNAL / Internal error<br/>no details leaked"]
```

Where each kind of error comes from:

| Error | Thrown in | Status | Code |
|---|---|---|---|
| Bad query value (`limit=0`, `mode=other`, repeated param, bad branch) | `validate.ts`, `routes.ts` | 400 | `BAD_REQUEST` |
| Bad run id | `service.getRun` | 400 | `BAD_REQUEST` |
| Run not found | `service.getRun` | 404 | `NOT_FOUND` |
| Unknown API path | `notFoundHandler` | 404 | `NOT_FOUND` |
| S3 unreachable, access denied, bad credentials | `s3-repository.ts` | 503 + `Retry-After: 5` | `UPSTREAM_UNAVAILABLE` |
| Anything unexpected | anywhere | 500 | `INTERNAL` |
| Not logged in | `apiGuard` | 401 | `LOGIN_REQUIRED` |
| Not on the list | `apiGuard` | 403 | `FORBIDDEN` |
| Non-GET method | `apiGuard` | 405 | `METHOD_NOT_ALLOWED` |

Startup errors are different: a `ConfigError` is **logged and the module stays off**; it never reaches a client.

**What happens when S3 misbehaves:**

| Situation | Behavior |
|---|---|
| The listing fails | The whole request fails with 503 |
| One report is missing, corrupt, too large, or has the wrong shape | That run is counted in `skipped`, the rest of the page still loads |
| One report read fails with a real S3 error (not "not found") | `Promise.all` rejects, so the whole request fails with 503 |

---

## 11. The standalone dev server

**File:** `dev/server.ts`. Lets you run the API without the portal, Auth0, MongoDB or Oracle.

```mermaid
flowchart TD
    A["node dev/server.ts"] --> B["port = PORT env or 7575"]
    B --> C["log = createLogger debug"]
    C --> D["settings = resolveSettings()<br/>with source overridden: s3 if REPORT_SOURCE is s3, otherwise local"]
    D --> E["express().use(OPERATOR_API_PATH, createApiRouter(settings, log))"]
    E --> F["listen on port, log the sample URL"]
```

- Source is **local** (the three files in `dev/samples/`) unless you set `REPORT_SOURCE=s3` plus your AWS profile to read the real bucket. This server decides its own source, so the `ENVIRONMENT` switch in `settings.ts` does **not** apply to it.
- It mounts the router **with no `apiGuard`**, so there is no login and no environment check. It is for development only.
- The dashboard's Vite dev server can proxy `/developer-portal/api/operator` to it (`DEVELOPER_PORTAL_MS=http://localhost:7575`).
- The script name `npm run dev:operator` lives in the host's `package.json`, not in this folder.

**Samples:** `sample-run-1.json` (build 101, branch `dev`, failed), `sample-run-2.json` (build 102, branch `dev`, failed), `sample-run-3.json` (build 103, branch `feature/PSDK-917-build-genai-playwright-based-e2e-test-suite`, passed). They are fake data with `example.invalid` links.

---

## 12. Things worth knowing

These are not bugs you must fix now. They are facts about how the code behaves that are easy to miss.

1. **No caching.** Every request that needs the run list calls S3 `ListObjectsV2` again (the full list, with paging). `/runs`, `/trends`, `/branches` each do this. This is fine for a small team but costs more S3 calls than before.
2. **`mode` / `status` filters on `/runs` read every report body.** With these filters the service must open all matching-branch reports before it can page. With a large bucket this can be slow and heavy.
3. **`/trends` filters after slicing.** It takes the newest `limit` runs and only then drops the ones that fail `mode`/`status`, so asking for `limit=30&mode=real` can return fewer than 30 points. `/runs` does it the other way (filter, then page).
4. **Order is by S3 upload time**, not by the report's `finishedAt`. They are normally the same.
5. **Guard errors have no request id.** `apiGuard` runs before `requestContext`, so 401/403/405 responses have no `x-request-id`, no security headers from `securityHeaders` and no log line. Errors raised inside the API router (400, 404, 503, 500) do have them.
6. **Run ids contain `/` when the branch does.** A URL must encode it (`feature%2Fx~101`). The dashboard does this in `RunsPage.tsx` (link) and `api.ts` (`encodeURIComponent` on the request). If you ever build a link by hand, encode the id.
7. **`development: true` turns off all authentication.** It must never be `true` in SIT. The environment check still applies, but `localhost` is in the allowed list. Where reports come from is a separate switch: the `ENVIRONMENT` constant in `settings.ts`.
8. **The three `portal-ui` helpers are assumed, not read.** Their source is not in this repository (section 5.4). Check the real file.
9. **Types are duplicated by hand** between `reports/types.ts` here and the dashboard's `types.ts`. A change to an API response shape must be made in both.
10. **The allow-list rules are no longer enforced by tests.** Keep `security/allowed-users.ts` lowercase, sorted and free of duplicates by hand. A malformed email still fails loudly at startup; a duplicate or unsorted list does not.
11. **There are no tests any more, and the dashboard's CI may still run them.** The tests in this folder and in `operator-dashboard` were deleted. The dashboard README says Drone's `build-app` step runs `npm ci && npm test && npm run build`. `npm test` is `vitest run`, which exits with an error when it finds no test files unless `--passWithNoTests` is passed. Also `vite.config.ts` still points `setupFiles` at the deleted `src/test/setup.ts`. Check the CI step before merging (a fix is a one-word change to the `test` script, or restoring the test files from git).
12. **Only partly verified.** The backend passed a strict `tsc` check and a run of the real API against the sample files, in a throwaway sandbox with a stub for `portal-ui`. The real host's TypeScript settings, the real `portal-ui`, Auth0 and S3 access were not available. The dashboard was never compiled here.

---

## 13. Glossary

| Term | Meaning |
|---|---|
| **Host / portal** | `developer-portal-ms`, the Express app that loads this module |
| **Module** | `operator-ms`, the folder this document describes |
| **Run** | One Playwright execution of the e2e suite on one branch with one Drone build number |
| **Run key** | `{ branch, build }`, which identifies a run and determines its S3 path |
| **Run id** | The key written as one string: `branch~build` |
| **Run ref** | A run as seen in the S3 *listing*: key + id + upload time. No report content yet |
| **Report** | The parsed content of one `report.json` |
| **Listing vs body** | Listing = just the key names and times (cheap). Body = the report file content (one S3 read each) |
| **Repository** | A storage backend that implements `ReportRepository` (S3 or local files) |
| **Service** | `ReportsService`, the code that decides what to fetch and combines results |
| **Guard** | A middleware that lets a request through or stops it (`apiGuard`, `uiGuard`) |
| **Allow-list** | The fixed list of emails in `security/allowed-users.ts` |
| **Auth0 session** | The login the portal already manages. Visible to this module as `req.oidc` |
| **Offset pagination** | Page 2 is requested with `?offset=30` (skip 30). The response's `nextOffset` tells you the next value, or `null` when finished |
| **Flaky test** | A test that failed at first and then passed on a retry |
| **Skipped (in a response)** | A run whose report could not be read. Not the same as a skipped *test* |
| **IRSA** | The AWS mechanism that lets a Kubernetes pod use an IAM role, so no keys are stored |
