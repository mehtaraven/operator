# operator-ms — Questions People Will Ask

Answers are based on the code in this repository. Where an answer depends on something outside it (the host portal, the AWS setup, the CI pipeline), it says so.

For depth, see [`CODE-FLOW.md`](CODE-FLOW.md) (how it works), [`S3-FLOW.md`](S3-FLOW.md) (S3 access) and [`SECURITY-AND-ENDPOINTS.md`](SECURITY-AND-ENDPOINTS.md) (security).

**Contents:** [Basics](#basics) · [Access and security](#access-and-security) · [S3 and data](#s3-and-data) · [Behavior and limits](#behavior-and-limits) · [Working with it](#working-with-it) · [Honest answers](#honest-answers)

---

## Basics

### 1. What is operator-ms and what problem does it solve?

It is the backend of the **Operator dashboard**, an internal tool for the Web SDK team. The Drone pipeline runs the Playwright e2e tests and uploads a `report.json` per run to S3. operator-ms reads those files and serves them as a JSON API, so the dashboard can show runs, failures, trends and flaky tests without anyone opening S3 or Drone logs.

### 2. Is it its own service?

No. It is a **module inside the developer portal server** (`developer-portal-ms`). The portal calls `registerOperator(app, options)` once at startup, and the module adds two things to the portal's Express app: the JSON API at `/developer-portal/api/operator/...` and the built React dashboard at `/operator/home/...`. It has no server, port or process of its own, except the optional development server in `dev/server.ts`.

### 3. Where do the dashboard and the backend meet?

The dashboard is a React app that the same portal server serves. In the browser it calls `/developer-portal/api/operator/reports/...` on the **same domain**, so the browser sends the portal's login cookie automatically. The dashboard never talks to S3 or AWS directly.

### 4. What is the URL to open it?

`https://devportal-sit.paymentus.io/operator/home`. There is no link to it in the portal, so people type the address. Sub-paths such as `/operator/home/trends` also work after a refresh.

### 5. Is there a database?

No. It is stateless. The only data source is S3, and every request reads from it fresh. The host's MongoDB and Oracle are not used by this module. Restarting the portal loses nothing.

---

## Access and security

### 6. Who can use it, and how is that enforced?

Only people on a fixed list of 4 emails in `security/allowed-users.ts`. Three checks apply, in order:

1. **The host check.** The module only switches itself on when the portal's own URL hostname is `devportal-sit.paymentus.io`, `localhost` or `127.0.0.1`. On any other host nothing is registered and `/operator/*` returns a normal 404.
2. **A portal login.** The user must be signed in through the portal's Auth0.
3. **The allow-list.** The signed-in user's email must be verified, end in `@paymentus.com`, **and** be on the list. Otherwise they get 403.

### 7. How do I add or remove a person?

Edit the array `OPERATOR_ALLOWED_EMAILS` in `security/allowed-users.ts` (lowercase, one address per line, sorted A–Z, no duplicates) and deploy. There is no admin screen and no database. A malformed email makes the module stay off and log why, instead of silently dropping the person.

### 8. Does it have its own login?

No. It reuses the portal's Auth0 session. The module only reads `req.oidc` that the portal's Auth0 middleware already put on the request. When the session expires, an API call returns 401 and the dashboard sends the browser to `/login` and back.

### 9. Can anyone change data through it?

No. The API accepts only `GET` and `HEAD` (anything else gets 405), and the S3 code only uses read commands (`ListObjectsV2`, `GetObject`). There is no write path.

### 10. Why can't it run in other environments?

It is meant for SIT only. The host check is in code (`security/environment.ts`), not in deployment settings, so a wrong config cannot enable it somewhere else. To allow another host, someone has to edit the list in a reviewed change.

---

## S3 and data

### 11. How does it get to S3, and where are the AWS keys?

Through the AWS SDK (`@aws-sdk/client-s3`). `api.ts` creates one client with only a region, and **no keys are stored anywhere in the code or settings**. The SDK finds credentials itself from the server's environment: an IAM role (IRSA) in the SIT cluster, or your own profile on a laptop. The cluster-side role setup is outside this repo. Details: `S3-FLOW.md`.

### 12. What S3 permissions does it need?

Two: `s3:ListBucket` on the bucket and `s3:GetObject` on the objects under the `e2e/` prefix. `S3-FLOW.md` has an example of the minimum policy (an example, not the real one on the bucket).

### 13. Which bucket and folder does it read, and how do I change that?

Bucket `paymentus-web-sdk-e2e-reports`, region `us-west-2`, prefix `e2e/`. Reports are expected at `e2e/<branch>/<build>/report.json`. The defaults are in `settings.ts`, and the host can override bucket, region and prefix with the `operatorReportBucket`, `operatorReportRegion` and `operatorReportPrefix` options.

### 14. Who decides the format of `report.json`, and what if it changes?

The Playwright reporter in the other repository (the `types.ts` header points at `packages/pixels/test/e2e/reporters/summary-reporter.ts`). This module's types are copied by hand and the dashboard has a second hand-copied version. The module only requires the basics (`meta.finishedAt` as a valid date, and numeric `totals`), defaults the lists to empty, and treats extra fields as pass-through. If the reporter changes a field the code relies on, the types in `reports/types.ts` and the dashboard's `types.ts` must be updated by hand.

### 15. Who decides if a failure is "environment" or "regression"?

The reporter, not this module. Each failure in `report.json` already carries `category` and `cause`. operator-ms only groups failures by `cause` and counts by `category`.

### 16. How is the pass rate calculated?

`passed ÷ (total − skipped)`, rounded to one decimal, using the numbers the reporter wrote in `totals`. A run where nothing ran counts as 100%.

---

## Behavior and limits

### 17. What happens when S3 is down, or the bucket or permissions are wrong?

The module does not crash, and the portal keeps running. The API answers **503** with the short AWS error name (such as `AccessDenied`, `NoSuchBucket` or `CredentialsProviderError`), and the dashboard shows a red banner explaining it (it calls `GET /reports/status`). A **single missing or corrupt report** is skipped and counted, and the rest of the page still loads. But a **real S3 error on one report read** fails the whole request, because the reads run together.

### 18. Is anything cached? Will it be slow with many runs?

Nothing is cached. Every request that needs the run list lists the bucket again, and a page downloads its reports in parallel (30 by default). That is fine for a small team and a modest bucket. It gets slower as the number of objects under `e2e/` grows, and filtering by `mode` or `status` downloads **every** report before it can page. The browser caches listings for 30 seconds and finished reports for a day.

### 19. How does pagination work?

Offset-based: `GET /runs?limit=30&offset=0`. The response includes `nextOffset`, which you pass back as `offset` for the next page, and it is `null` on the last page. `limit` is 1–100 (default 30) and `offset` is 0–10000.

### 20. What is a "run id"? Why `branch~build`?

It is the run's branch and Drone build number joined by `~`, for example `dev~102` or `feature/PSDK-917-x~103`. `~` is safe as a separator because it can never appear in a valid branch or build number. A branch can contain `/`, so in a URL the id **must be URL-encoded** (`feature%2Fx~103`). The dashboard does this. The id is also validated before it is ever turned into an S3 key, so a crafted id cannot reach other files.

---

## Working with it

### 21. How do I run and test it without AWS?

Two ways. In `settings.ts`, change `ENVIRONMENT` from `"SIT"` to `"local"`, restart, and the module reads the three sample files in `dev/samples/` (change it back before committing). Or run the standalone dev server, `npm run dev:operator` (port 7575), which has no login and always uses the samples. `REPORT_SOURCE=s3` plus an AWS profile makes that server read the real bucket.

### 22. Something is broken. Where do I look first?

1. **The dashboard banner or the `/status` response.** It names the problem (`AccessDenied`, `CredentialsProviderError`, and so on).
2. **The server logs.** They are one JSON object per line on stdout. Every API request logs its method, path, status and duration, with a `requestId` that also appears in error responses. Storage problems log messages such as `s3 listing failed`, `s3 read failed`, `report too large, skipped` and `unreadable report skipped`.
3. **Startup.** If the whole module is missing (`/operator/*` is a 404), the host is not on the allowed list, or a config error was logged. Search the startup logs for `operator dashboard not enabled` or `Invalid operator settings`.
4. **S3 by hand.** The AWS CLI commands in `S3-FLOW.md` section 14 reproduce what the app does.

### 23. How do I add a new feature or page?

Backend: add a folder shaped like `reports/` (routes, service, repository) and mount its router in `api.ts`. Frontend: add `features/<name>/` and register it in `features/registry.ts`.

---

## Honest answers

### 24. What did you change from the original, and why?

The original worked but had more machinery than a small internal tool needs. It was simplified, without changing what the dashboard shows: the S3 cache layer, the custom concurrency pool, the heap-based top-10, and cursor pagination were removed (replaced by plain sorting, `Promise.all` and an `offset`). The run ids changed from base64 to readable `branch~build`. The four security files moved into `security/`. A single `ENVIRONMENT` constant now chooses S3 or sample files. Tests and old design docs were removed, and new docs were added in `docs/`.

### 25. What are the known weak spots?

- **No tests.** The test files were deleted. The backend was type-checked and run against the samples in a throwaway sandbox, but there is no automated test suite now.
- **The dashboard CI may fail.** The dashboard README says Drone runs `npm test`. With the tests deleted, `vitest run` fails when it finds no test files, and `vite.config.ts` still points at a deleted setup file. Check that CI step.
- **No cache** (see question 18).
- **`/trends` filters after it takes the newest `limit` runs**, so a `mode` or `status` filter can return fewer points than asked for.
- **Guard errors (401, 403, 405) have no request id** and no log line, because they happen before the request-id step.
- **Three helper functions come from the host** (`../../src/portal-ui`). Their source is not in this repo, and the docs describe them from how they are used. Confirm them in the real file.
- **The module's folder depth matters.** That same import path means the folder must stay at the same depth in the host.

### 26. What would you improve next?

In order of value: restore or replace the tests (or at least make CI tolerant), add a small cache or a limit on parallel downloads if the bucket grows, make `/trends` filter the same way `/runs` does, and give the guard errors a request id. None of these is needed for SIT today.
