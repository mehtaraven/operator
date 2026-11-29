# 04 · Operator module inside developer-portal-ms

**Status:** Implemented (not yet run in SIT) · **Date:** 2026-11-06 · **Supersedes:** [01](01-operator-platform.md) and [02](02-sit-hosting-and-opt-in.md) on *where the backend runs and how it is deployed*

## 1. Summary

The operator dashboard's backend (read e2e reports from S3, cache, calculate pass rates and trends) now runs **inside the
already-deployed `developer-portal-ms`**, as a self-contained module: `services/developer-portal-ms/modules/operator-ms/`.
There is no separate pod. It switches itself on **only in SIT (and on a developer's machine)**, decided in code from the
service's own public address. Merging the code and deploying `developer-portal-ms` the normal way is the whole deployment:
no Argo app, Helm values, ECR repository or Terraform change.

## 2. Why

Docs 01 and 02 deployed the backend as its own service (`pixel-operator-ms`). A new pod needs an ECR repository, a Helm values
file, an Argo application and a ServiceAccount with an AWS role: infrastructure work owned by DevOps. The goal became:
**ship through the repos and pipelines we already use, with no infrastructure changes.** The only already-deployed service
that also hosts the dashboard's login and pages is developer-portal-ms, so the backend moved there.

## 3. Decisions

| # | Decision | Why | Alternatives rejected |
|---|---|---|---|
| D1 | Backend is one **self-contained module** with a single public entry (`index.ts`) | Easy to read, test and later lift out into its own service | Spreading files through `src/` |
| D2 | **Environment hard-coded in code**: enabled only when the service's own base URL host is `devportal-sit.paymentus.io`, `localhost` or `127.0.0.1` (exact match) | Production cannot expose it, and there is no setting to forget. The Auth0 base URL already differs per environment | An opt-in flag in the SIT values file (needs a DevOps change, and can be added to prod by mistake) |
| D3 | **No new required setting**: defaults for bucket, region and prefix; optional `--operator-report-*` overrides | Nothing to change in any values file | Mandatory config |
| D4 | **In-process**: no proxy hop, no service token, no TLS between services | Fewer moving parts and nothing to secure between two pods | A second pod behind the gateway proxy |
| D5 | S3 is read with the **AWS default credential chain** (no keys in code or config) | Works with whatever identity the pod already has | Static keys |
| D6 | A staff-only **status endpoint** says whether storage is reachable and why not | The one thing code cannot guarantee is the pod's S3 permission; this makes the first SIT run self-explaining | Guessing from an empty page |
| D7 | Dashboard restyled like the portal; light/dark preference shared through `localStorage.theme` | One consistent product | Separate look |
| D8 | paymentus-web-sdk keeps **only** the e2e reporter and the Drone upload step | Backend lives where it is deployed | Keeping the code in two repos |

## 4. Architecture

```mermaid
flowchart LR
  Drone["Drone e2e run<br/>(paymentus-web-sdk)"] -->|"upload-e2e-reports<br/>report.json per build"| S3[("S3<br/>paymentus-web-sdk-e2e-reports<br/>e2e/&lt;branch&gt;/&lt;build&gt;/")]
  Staff(["Web SDK team member"]) -->|"Cloudflare / VPN"| DP
  subgraph SIT["developer-portal SIT: the existing developer-portal-ms pod"]
    DP["developer-portal-ms<br/>login (Auth0) + portal website"]
    subgraph MOD["modules/operator-ms  (this module)"]
      GUARD["environment guard<br/>+ staff / read-only checks"]
      UI[["dashboard files<br/>/operator/home/"]]
      API["operator API<br/>/developer-portal/api/operator/reports/*"]
      CORE["reports: validate, cache, calculate"]
      GUARD --> UI
      GUARD --> API --> CORE
    end
    DP --> GUARD
  end
  CORE -->|"AWS default credentials<br/>read-only"| S3
  Prod["production developer-portal-ms"] -. "host not allowed:<br/>nothing registered, /operator/* is 404" .-x MOD
```

Folders:

```
developer-portal/
├─ services/developer-portal-ms/
│  ├─ src/                          existing service (small edits: index.ts, handlers.ts)
│  └─ modules/operator-ms/             ◀── the backend module
│     ├─ index.ts                   the only public entry
│     ├─ environment.ts             hard-coded SIT-only guard
│     ├─ allowed-emails.ts          the email allow-list, data only (the only file to edit to add or remove a person)
│     ├─ allowed-users.ts           validates and normalises that list
│     ├─ access.ts                  access rule (allow-list), login / read-only middleware
│     ├─ api.ts                     the JSON API router (no host dependency)
│     ├─ router.ts                  registers API + dashboard files on the host (the one host-dependent file)
│     ├─ settings.ts                defaults and validation
│     ├─ reports/                   the e2e reports feature
│     ├─ shared/                    small helpers
│     ├─ dev/                       standalone dev server + sample reports
│     ├─ tests/                     all tests for the module
│     └─ docs/                      these documents
└─ apps/
   ├─ operator-dashboard/           ◀── the frontend (React app)
   └─ portal/                       nothing (no link to the dashboard in the portal)
```

## 5. Request flow

```mermaid
sequenceDiagram
  autonumber
  actor U as Staff browser
  participant CF as Cloudflare / VPN
  participant DP as developer-portal-ms
  participant M as operator module
  participant S3 as S3 (e2e reports)

  U->>CF: open /operator/home/
  CF->>DP: allowed network only
  DP->>M: environment allowed? signed in? staff?
  M-->>U: dashboard files
  U->>DP: GET /developer-portal/api/operator/reports/runs
  DP->>M: GET/HEAD only, signed in, staff
  M->>M: validate input, cache lookup
  M->>S3: list keys (on cache miss), read only the reports it returns
  M-->>U: JSON (runs, cursor, pass rates)

  alt not signed in
    M-->>U: 401 (API) / redirect to login (page)
  else signed in, not staff
    M-->>U: 403
  else not GET or HEAD
    M-->>U: 405
  else S3 cannot be read
    M-->>U: 503 + the status endpoint explains why
  end
```

## 6. The hard-coded environment guard

```mermaid
flowchart TD
  A[developer-portal-ms starts] --> B["hostname of --auth0-base-url"]
  B --> C{exactly one of:<br/>devportal-sit.paymentus.io<br/>localhost<br/>127.0.0.1 ?}
  C -- "no (production, look-alike, missing, malformed)" --> D["register nothing<br/>/operator/* is a plain 404"]
  C -- yes --> E["register dashboard + API"]
  E --> F{request}
  F -->|signed out| G["401 / login redirect"]
  F -->|signed in, not on the allow-list| H[403]
  F -->|allowed, not GET/HEAD| I[405]
  F -->|allowed, GET| J[served]
```

Matching is on the **exact hostname** of a parsed URL, so `devportal-sit.paymentus.io.evil.com`, `https://devportal-sit.paymentus.io@evil.com`,
`sub.devportal-sit.paymentus.io` and `https://evil.com/devportal-sit.paymentus.io` are all blocked, and a missing or unparsable value is
blocked (fail closed). The list is `OPERATOR_ALLOWED_HOSTS` in `environment.ts`; changing it is a reviewed code change, not a deployment setting.
There is no "Operator" button in the portal: people open the direct URL.

## 6a. Who may use it: the email allow-list

Being signed in is not enough. A request is allowed only when the Auth0 session user has `email_verified === true`, an email on `@paymentus.com`, AND that email is in
`OPERATOR_ALLOWED_EMAILS` (`allowed-emails.ts`; parsed by `allowed-users.ts`). The list is frozen and normalised once at start-up (trim, lower-case, de-duplicate) into a set, so each request is one lookup; case does not matter.

- **Add or remove a person:** edit the list, open a PR, deploy to SIT. There is no deployment setting for it, and git history shows who changed access.
- **Fail closed:** an empty list admits nobody; a malformed entry (not an email) leaves the module disabled and logs an error, instead of silently skipping the entry.
- **Results:** signed out gets a login redirect (pages) or 401 (API); signed in but not on the list gets 403; non-GET on the API gets 405.
- Emails only, no secrets, go in the list.

## 7. S3 access: the one thing code cannot fix

The module reads the bucket with the **AWS default credential chain**: environment variables, SSO/profile (on a laptop), a pod role (IRSA), or the
node's instance role. Whether the developer-portal pod can read `s3://paymentus-web-sdk-e2e-reports/e2e/*` depends on AWS permissions, not on code.

Open `GET /developer-portal/api/operator/reports/status` (the dashboard also shows a red banner on its pages):

| Answer | Meaning | What to do |
|---|---|---|
| `{ "reachable": true }` | Credentials, bucket and prefix work | Nothing |
| `reason: "AccessDenied"` | The pod's AWS identity may not read the bucket | The bucket owner grants that identity read access (example below) |
| `reason: "CredentialsProviderError"` | The pod has no AWS credentials at all | Ask DevOps which role the pod can assume |
| `reason: "NoSuchBucket"` | Wrong bucket name or region | Check `--operator-report-bucket` / `--operator-report-region` (defaults: `paymentus-web-sdk-e2e-reports`, `us-west-2`) |

Example read-only grant on the **bucket** side (replace the placeholder with the role the pod actually uses; the account and role are not known here):

```json
{
  "Effect": "Allow",
  "Principal": { "AWS": "<ROLE_ARN_OF_THE_DEVELOPER_PORTAL_POD>" },
  "Action": ["s3:ListBucket", "s3:GetObject"],
  "Resource": ["arn:aws:s3:::paymentus-web-sdk-e2e-reports", "arn:aws:s3:::paymentus-web-sdk-e2e-reports/e2e/*"]
}
```

## 8. What the host service touches

| File | Change |
|---|---|
| `src/index.ts` | one `registerOperator(...)` call; four optional `--operator-report-*` options; login `fromUrl` allowance for `/operator/home` |
| `src/portal-ui.ts` | exports three small helpers the module reuses; no-store policy covers `/operator/home` |
| `tsconfig.json` | compiles `modules/` (tests and dev server excluded) |
| `package.json` / `package-lock.json` | `@aws-sdk/client-s3`, script `dev:operator` |

## 9. Deployment

Normal flow: merge developer-portal; Drone's `build-app` step builds the dashboard (`npm ci && npm test && npm run build` in `apps/operator-dashboard`),
`developerPortal.Dockerfile` copies its `build/` into the image next to the service, and SIT runs the new image as it does for any developer-portal change.
The service still starts at `./dist/src/index.js` (verified: the module compiles beside `src/` and does not change the output layout).

After the first SIT deploy: (1) open `/operator/home/` as a person on the allow-list; (2) open `.../reports/status`; (3) as a `@paymentus.com` user who is not on the list expect 403; (4) production
`/operator/home/` must be 404.

## 10. Verification done (2026-11-06)

| What | Result |
|---|---|
| Module tests (guard matrix, access, API, reports, shared, settings, registration) | 200 passing with the rest of the service; the module is 99% line-covered |
| Service type check and compiled layout | clean; `dist/src/index.js` present, tests and dev files excluded |
| Standalone dev server | list, paging, filters, detail, trends, branches, status, bad input (400) and unknown route (404) all behave |
| Dashboard | 18 tests pass; production build succeeds; built CSS contains the portal's colors and fonts |
| **Not verified** | the dashboard in a browser (visual look), anything running in SIT, the pod's S3 permission, the SIT Auth0 session carrying `email_verified` |

Pre-existing and unrelated: `tests/handler.spec.ts` in developer-portal-ms is an empty tracked file, so jest reports one failing suite; it fails without this module too.

## 11. Risks and open questions

| Risk | Impact | Mitigation |
|---|---|---|
| Pod cannot read the bucket | Dashboard shows the red banner, no data | Status endpoint names the reason; bucket-side grant (section 7) |
| SIT's Auth0 base URL is not exactly `devportal-sit.paymentus.io` | Module stays disabled in SIT | The log line says why; the value in the SIT values file was read as `https://devportal-sit.paymentus.io/` |
| SIT also serves `developer.paymentus.io` (second ingress host) | Operator pages might be reachable on that name in SIT | Staff check stays; optional Cloudflare rule on `/operator/*` |
| Code ships in the production image (switched off) | None functionally; extra dependency (AWS SDK) in the image | Fail-closed guard, covered by tests |
| Express 4 differences | Async errors would hang requests | `asyncHandler` on every route, tested |

## 12. Extending, and extracting later

- **New feature** (for example LLM failure analysis): add a folder shaped like `reports/` (routes, service, repository), mount its router in `api.ts`.
  On the dashboard add `features/<name>/` and one line in `features/registry.ts`.
- **Lift it into its own service later**: `modules/operator-ms/` has one entry point and one host-dependent file (`router.ts`). Create a service,
  call `createApiRouter` from `api.ts` (as `dev/server.ts` already does), add the login and hosting you need, and delete the module here.
