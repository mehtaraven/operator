# How operator-ms Reaches S3 — The Complete Picture

This document answers six questions, in order:

1. [How does the app get to S3?](#2-the-short-answers)
2. [Where in the code does it happen?](#3-where-it-happens-in-the-code)
3. [What does it use to get there?](#5-what-it-uses-the-aws-sdk)
4. [Where is the configuration?](#6-configuration-used-for-s3)
5. [How does it log in? (credentials)](#7-credentials-how-it-proves-who-it-is)
6. [What happens when data comes back?](#9-what-happens-after-the-data-comes-back)

It also covers the exact S3 calls per endpoint, errors, permissions, and how to test access by hand.

> **What I can and cannot see.** Everything below about *this module* comes from the code in this repository. Three things live outside it and I could not look at them: the host portal's `package.json` (which pins the AWS SDK version), the Kubernetes/IAM setup that gives the SIT pod its role, and the bucket policy. Where an answer depends on those, it is marked **(outside this repo)**.

---

## 1. S3 in one sentence

When someone opens the dashboard, the backend asks S3 for a **list of the files** in one bucket folder and then **downloads a few `report.json` files**, using the AWS SDK and whatever AWS identity the server process already has. Nothing is written to S3, nothing is cached, and no AWS password or key is stored in the code.

---

## 2. The short answers

| Question | Answer |
|---|---|
| **How does the app reach S3?** | Through the official AWS SDK for JavaScript, package `@aws-sdk/client-s3`. The code creates one `S3Client` and sends two kinds of command to it. |
| **Where does it happen?** | Client created in `api.ts` (once, at startup). All S3 calls are in `reports/s3-repository.ts`. |
| **What does it use?** | `S3Client`, `ListObjectsV2Command`, `GetObjectCommand` from `@aws-sdk/client-s3`. Over HTTPS. |
| **What config is used?** | Bucket `paymentus-web-sdk-e2e-reports`, region `us-west-2`, prefix `e2e/`, max report size 10 MB. All defined in `settings.ts`. Bucket, region and prefix can be overridden by the host. |
| **How does it log in?** | It does not. The code passes **no credentials**. The AWS SDK finds them itself from the environment of the running server (an IAM role in the SIT cluster, a profile on a laptop). |
| **What happens to the data?** | Text → `parseReport` (validate) → computed into pages, charts, analysis → JSON to the browser → forgotten. No cache. |
| **Can it change anything in S3?** | No. The code only imports read commands. |

---

## 3. Where it happens in the code

Only **three files** touch S3 or decide how to. Everything else works with plain objects.

```mermaid
flowchart TD
    subgraph CONFIG["Decides WHAT to read"]
        ST["settings.ts<br/>bucket, region, prefix, size limit<br/>plus the ENVIRONMENT switch"]
    end

    subgraph WIRING["Builds the connection, once at startup"]
        AP["api.ts<br/>createApiRouter<br/>new S3Client with region<br/>new S3ReportRepository"]
    end

    subgraph ACCESS["Talks to S3, on every request"]
        S3R["reports/s3-repository.ts<br/>listRuns, getReport, ping"]
    end

    subgraph USERS["Use S3 only through an interface"]
        SV["reports/service.ts<br/>ReportsService"]
        RT["reports/routes.ts<br/>the 5 endpoints"]
    end

    ST --> AP
    AP --> S3R
    S3R --> SV
    SV --> RT
    S3R -- "ListObjectsV2 and GetObject over HTTPS" --> AWS[("AWS S3<br/>paymentus-web-sdk-e2e-reports")]
```

| File | Its part in S3 access |
|---|---|
| `settings.ts` | Holds the bucket, region, prefix and size limit, and the `ENVIRONMENT` switch that says whether to use S3 at all |
| `router.ts` | Calls `resolveSettings` at startup and hands the result to `createApiRouter` |
| `api.ts` | Creates the `S3Client` and the `S3ReportRepository`. Chooses S3 or local files |
| `reports/s3-repository.ts` | **The only file that sends requests to S3** |
| `reports/repository.ts` | The interface `S3ReportRepository` implements, plus `parseReport` which validates what S3 returns |
| `reports/run-id.ts` | Validates the branch and build before they are used to build an S3 key |
| `reports/service.ts` | Calls the repository. Does not know it is S3 |
| `shared/errors.ts` | `upstreamUnavailable`, the 503 error used when S3 fails |

---

## 4. The two moments: startup versus request

The connection object is built **once**. Requests to S3 happen **later, on demand**. Nothing talks to S3 at startup, so a wrong bucket or missing credential does **not** stop the portal from starting. It shows up on the first request.

```mermaid
flowchart LR
    subgraph ONCE["ONCE, when the portal starts"]
        direction TB
        A1["registerOperator"] --> A2["resolveSettings<br/>validate bucket, region, prefix"]
        A2 --> A3["createApiRouter"]
        A3 --> A4{"settings.source is s3?"}
        A4 -- "yes" --> A5["new S3Client region<br/>no network call yet"]
        A5 --> A6["new S3ReportRepository<br/>bucket, prefix, maxReportBytes"]
        A4 -- "no (local)" --> A7["LocalReportRepository<br/>S3 is never used"]
    end

    subgraph EVERY["ON EVERY REQUEST that needs data"]
        direction TB
        B1["route handler"] --> B2["ReportsService"]
        B2 --> B3["repository.listRuns / getReport / ping"]
        B3 --> B4["client.send command"]
        B4 --> B5["AWS S3"]
    end

    ONCE -. "the same client is reused" .-> EVERY
```

The same `S3Client` is reused for every request, so the SDK can keep HTTPS connections open between calls.

---

## 5. What it uses: the AWS SDK

```ts
import { GetObjectCommand, ListObjectsV2Command, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
```

- This is the **AWS SDK for JavaScript v3** (the `S3Client` plus `*Command` style is v3). The package comes from the host's `package.json` **(outside this repo)**.
- A request is made by building a command object and calling `client.send(command)`.
- By default the SDK sends **HTTPS** requests to the regional S3 endpoint for the configured region and **signs each request** with the credentials it found (AWS Signature Version 4). This code sets no custom endpoint, proxy or path style, so none of that is changed here. If SIT reaches S3 through a VPC endpoint or a proxy, that is network configuration **(outside this repo)**.

### The only S3 operations the code uses

| Operation | Command | Used by | Purpose |
|---|---|---|---|
| List objects | `ListObjectsV2Command` | `listRuns()` and `ping()` | Get the names and upload times of the report files |
| Read an object | `GetObjectCommand` | `getReport()` | Download one `report.json` |

There is no `PutObject`, `DeleteObject`, or any other command anywhere in the module. The dashboard cannot modify the bucket.

---

## 6. Configuration used for S3

### 6.1 What is configured and where

| Setting | Value | Defined in | Can the host override it? |
|---|---|---|---|
| Bucket | `paymentus-web-sdk-e2e-reports` | `settings.ts` → `DEFAULT_BUCKET` | Yes, option `operatorReportBucket` |
| Region | `us-west-2` | `settings.ts` → `DEFAULT_REGION` | Yes, option `operatorReportRegion` |
| Key prefix | `e2e/` | `settings.ts` → `DEFAULT_PREFIX` | Yes, option `operatorReportPrefix` |
| Max report size | 10 MB (`10 * 1024 * 1024`) | `settings.ts`, inside `resolveSettings` | No, fixed in code |
| Report file name | `report.json` | `reports/s3-repository.ts` → `REPORT_FILE` | No, fixed in code |
| Use S3 at all? | `"SIT"` means yes, `"local"` means no | `settings.ts` → `ENVIRONMENT` | No, edit the constant |

Validation (in `resolveSettings`, at startup): the bucket must look like an S3 bucket name, the region like `us-west-2`, and the prefix must end with `/`. A bad value makes the whole operator module stay **off** and logs why. It does not crash the portal.

### 6.2 What is deliberately NOT configured

The module has **no** access key, no secret key, no session token, no role ARN, no endpoint URL and no profile name. `api.ts` creates the client with only a region:

```ts
new S3Client({ region: settings.s3.region })
```

### 6.3 How the values travel

```mermaid
flowchart LR
    subgraph SRC["Where the values come from"]
        D["settings.ts defaults<br/>bucket paymentus-web-sdk-e2e-reports<br/>region us-west-2<br/>prefix e2e/"]
        H["Host options, optional<br/>operatorReportBucket<br/>operatorReportRegion<br/>operatorReportPrefix"]
        E["ENVIRONMENT constant<br/>SIT = use S3<br/>local = do not use S3"]
    end

    D --> R["resolveSettings<br/>given value or default,<br/>then validate each one"]
    H --> R
    R -- "settings.s3 = bucket, region, prefix, maxReportBytes" --> A["api.ts createApiRouter"]
    E --> R2["settings.source = s3 or local"]
    R --> R2
    R2 --> A

    A -- "region only" --> C["new S3Client"]
    A -- "bucket, prefix, maxReportBytes" --> P["new S3ReportRepository"]
    C --> P

    X["AWS credentials<br/>NOT in code or settings<br/>found by the SDK at run time"] -. "used when a request is sent" .-> C
```

`api.ts` also passes two **non-secret** facts to the `/status` endpoint so the dashboard can show them: `{ bucket, prefix }`.

---

## 7. Credentials: how it proves who it is

### 7.1 The idea

The code never handles a password. The AWS SDK looks for credentials by itself, using its **default credential provider chain**. It tries a list of places and uses the first one that gives it credentials. The author's comment in `s3-repository.ts` states the intent: *"IRSA role in the cluster, AWS_PROFILE locally. Static AWS keys are never used."*

```mermaid
flowchart TD
    A["First client.send call"] --> B["SDK needs credentials"]
    B --> C{"Environment variables?<br/>AWS_ACCESS_KEY_ID and friends"}
    C -- "found" --> USE["Sign the request with them"]
    C -- "no" --> D{"A profile?<br/>AWS_PROFILE and ~/.aws files"}
    D -- "found" --> USE
    D -- "no" --> E{"Web identity token?<br/>AWS_ROLE_ARN + AWS_WEB_IDENTITY_TOKEN_FILE<br/>this is IRSA in Kubernetes"}
    E -- "found" --> USE
    E -- "no" --> F{"Container or instance role?"}
    F -- "found" --> USE
    F -- "no" --> FAIL["Error: CredentialsProviderError"]
    USE --> OK["Request goes to S3"]
```

The exact order and the full list of sources are defined by the SDK, not by this code, so treat the order in this diagram as typical rather than guaranteed. What matters in practice:

| Where the server runs | Where the credentials come from |
|---|---|
| **SIT cluster** | An IAM role attached to the pod through IRSA. The cluster injects the role and a token file, and the SDK exchanges them for short-lived credentials. No keys to store or rotate. **(Setup is outside this repo.)** |
| **Your laptop** | Your own AWS identity, usually a profile selected with `AWS_PROFILE`, or credentials from `aws configure` / SSO |

If the SDK finds nothing, requests fail with `CredentialsProviderError`. If it finds an identity that is not allowed to read the bucket, they fail with `AccessDenied`.

---

## 8. The S3 calls, exactly

### 8.1 Listing: `ListObjectsV2`

Used by `listRuns()`. It answers "which runs exist?" without downloading any report.

```
ListObjectsV2 { Bucket: <bucket>, Prefix: "e2e/", ContinuationToken: <token or none> }
```

- S3 returns **at most 1000 objects per call**. When the answer is cut off (`IsTruncated`), S3 also returns a `NextContinuationToken`, and the code calls again with it until the list is complete.
- The count is of **every object under the prefix**, not only `report.json` files. Extra files stored there (screenshots, traces) increase the number of calls.
- For each object the code reads the `Key` and `LastModified`.

```mermaid
flowchart TD
    A["listRuns"] --> B["token = none, runs = empty"]
    B --> C["ListObjectsV2 with Prefix e2e/ and token"]
    C --> D["for each object in the page"]
    D --> E{"Key matches<br/>prefix + branch/build/report.json<br/>with a valid branch and build?"}
    E -- "yes" --> F["add a run: branch, build,<br/>id = branch~build,<br/>storedAt = LastModified"]
    E -- "no, but ends with /report.json" --> G["count as ignored, warn later"]
    E -- "no, other file" --> H["skip silently"]
    F --> I{"IsTruncated?"}
    G --> I
    H --> I
    I -- "yes" --> J["token = NextContinuationToken"]
    J --> C
    I -- "no" --> K["sort newest first by LastModified"]
    K --> L["return the list of runs"]
```

**Example with 2,300 objects under `e2e/`:** 3 calls (1000, 1000, 300).

**How a key becomes a run** (`parseKey`):

```
Key:  e2e/feature/my-branch/42/report.json
      └─┬─┘└───────┬───────┘└┬┘└────┬────┘
     prefix      branch    build   file name
Run:  { branch: "feature/my-branch", build: "42", id: "feature/my-branch~42" }
```

The order of runs comes from **S3's `LastModified` (upload time)**, not from the report's own `finishedAt`.

### 8.2 Reading: `GetObject`

Used by `getReport(key)`. It downloads one report.

```
GetObject { Bucket: <bucket>, Key: "e2e/<branch>/<build>/report.json" }
```

```mermaid
flowchart TD
    A["getReport(key)"] --> B{"valid branch and build?"}
    B -- "no" --> NONE["return undefined<br/>S3 is never called"]
    B -- "yes" --> C["objectKey = prefix + branch + / + build + /report.json"]
    C --> D["GetObject"]
    D -- "error NoSuchKey or HTTP 404" --> NONE
    D -- "any other error" --> ERR["log warning, throw 503"]
    D -- "ok" --> E{"ContentLength over 10 MB?"}
    E -- "yes" --> F["log warning, destroy the stream"]
    F --> NONE
    E -- "no" --> G["read the body as UTF-8 text"]
    G --> H["parseReport(text)"]
    H -- "not a valid report" --> I["log warning unreadable"]
    I --> NONE
    H -- "valid" --> OK["return the RunReport"]
```

### 8.3 Reachability check: `ListObjectsV2` with `MaxKeys: 1`

Used by `ping()` for the `/status` endpoint. It asks for a single key, which is enough to prove that the **credentials work, the bucket exists and the prefix is readable**, without reading any report.

### 8.4 Which endpoint makes which S3 calls

| Endpoint | `ListObjectsV2` | `GetObject` |
|---|---|---|
| `GET /runs` (no `mode`/`status` filter) | All pages | One per run on the requested page (up to `limit`) |
| `GET /runs` with `mode` or `status` | All pages | **One per run (every run, or every run on the chosen branch)**, then it filters |
| `GET /runs/:id` | **None** | Exactly 1 |
| `GET /trends` | All pages | Up to `limit` (newest runs) |
| `GET /branches` | All pages | None |
| `GET /status` | 1 call, `MaxKeys: 1` | None |

Two facts to keep in mind:

- **There is no cache.** Every request that lists, lists again from scratch.
- **The report downloads for one request run in parallel** (`Promise.all`) with no upper limit. A request for 30 runs makes up to 30 simultaneous `GetObject` calls. A `mode`/`status` filter on a large bucket can make many more.

---

## 9. What happens after the data comes back

The data goes through the same few steps every time, and **nothing is kept** afterwards.

```mermaid
flowchart LR
    S3[("S3 object<br/>report.json")] -- "GetObject Body" --> T["UTF-8 text<br/>(max 10 MB)"]
    T --> PR["parseReport<br/>checks meta, totals, dates, counts<br/>defaults areas, failures, flaky"]
    PR -- "invalid" --> SK["undefined<br/>counted as skipped"]
    PR -- "valid" --> RR["RunReport in memory"]

    RR --> L["listRuns<br/>toSummary: meta, totals, passRate"]
    RR --> G["getRun<br/>analyzeRun: tests, counts, causes, areas"]
    RR --> TR["getTrends<br/>buildTrends: points, stats, top 10"]

    L --> J["JSON response"]
    G --> J
    TR --> J
    J --> B["Browser"]
    J -. "then the report is discarded" .-> X["garbage collected<br/>no cache, no database, no disk"]
```

Step by step for one report:

1. `object.Body.transformToString("utf-8")` turns the downloaded stream into a string.
2. `parseReport(text)` parses the JSON and checks the minimum the dashboard needs. Anything that does not pass becomes `undefined`.
3. The service computes what the endpoint needs from the valid report: a summary row (`passRate`), a full analysis (`analyzeRun`) or trend data (`buildTrends`).
4. The route sends it as JSON with a `Cache-Control` header. The report object is then dropped.

**One bad file never breaks a page.** A missing, corrupt, oversized or wrongly shaped report becomes `undefined`, which the service counts in `skipped`. The rest of the page still loads.

### The whole trip for one dashboard request

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant API as operator API (routes.ts and service.ts)
    participant R as S3ReportRepository
    participant SDK as S3Client (AWS SDK)
    participant S3 as AWS S3

    B->>API: GET /reports/runs?limit=2
    API->>R: listRuns()
    R->>SDK: send(ListObjectsV2Command)
    SDK->>SDK: find credentials, sign the request
    SDK->>S3: HTTPS ListObjectsV2 (Bucket, Prefix e2e/)
    S3-->>SDK: keys + LastModified (up to 1000)
    SDK-->>R: page of objects
    R->>R: parse keys, sort newest first
    R-->>API: list of runs
    API->>API: keep the newest 2
    par one request per run, in parallel
        API->>R: getReport(run 1)
        R->>SDK: send(GetObjectCommand)
        SDK->>S3: HTTPS GetObject (Key e2e/.../report.json)
        S3-->>SDK: JSON body
        SDK-->>R: stream
    and
        API->>R: getReport(run 2)
        R->>SDK: send(GetObjectCommand)
        SDK->>S3: HTTPS GetObject
        S3-->>SDK: JSON body
        SDK-->>R: stream
    end
    R->>R: text, size check, parseReport
    R-->>API: two reports
    API->>API: toSummary, passRate
    API-->>B: JSON page of 2 runs
```

---

## 10. When S3 fails

### 10.1 What the code does with an error

Any S3 or SDK failure is turned into one **503 `UPSTREAM_UNAVAILABLE`** error by `storageUnavailable()` in `s3-repository.ts`. The error carries only the **short error name** (for example `AccessDenied`) as its `reason`. The message text, ARN and any secret are never included. If the name does not look like a plain identifier, the reason becomes `"Error"`.

```mermaid
flowchart TD
    A["S3 or the SDK throws"] --> B{"which call?"}
    B -- "ListObjectsV2 in listRuns" --> C["storageUnavailable: 503, reason = error name"]
    B -- "GetObject in getReport" --> D{"NoSuchKey or HTTP 404?"}
    D -- "yes" --> E["undefined: that run is skipped,<br/>the rest of the page loads"]
    D -- "no" --> C
    B -- "ListObjectsV2 in ping" --> F["storageUnavailable: 503, reason = error name"]

    C --> G["errorHandler<br/>sends 503 with Retry-After 5<br/>body: code UPSTREAM_UNAVAILABLE"]
    F --> H["service.status catches it<br/>returns reachable false and the reason"]
    G --> I["Dashboard shows<br/>Could not load data"]
    H --> J["Dashboard StorageBanner shows<br/>Cannot read the e2e reports and the reason"]
```

**Important consequence:** a real S3 error on **one** report read fails the **whole** request with a 503, because the reads run together in `Promise.all`. Only "not found", "too large" and "not a valid report" are tolerated per run.

### 10.2 What the error names usually mean

The dashboard's storage banner has hints for the first three.

| `reason` | Usually means | Check |
|---|---|---|
| `CredentialsProviderError` | The SDK found **no credentials** at all | Pod role / IRSA in SIT. `AWS_PROFILE` or SSO login on a laptop |
| `AccessDenied` | Credentials found, but that identity is **not allowed** to read this bucket or prefix | The role's policy and the bucket policy |
| `NoSuchBucket` | The bucket name is wrong, or it is in another account | `operatorReportBucket` / `DEFAULT_BUCKET` |
| `ExpiredToken` / `InvalidAccessKeyId` / `SignatureDoesNotMatch` | Stale or wrong credentials | Refresh the login, check environment variables |
| `PermanentRedirect` or similar | The region does not match where the bucket really is | `operatorReportRegion` / `DEFAULT_REGION` |
| `Error` | The error had no usable name | Look at the server log line `s3 listing failed` / `s3 read failed` / `s3 ping failed` |

These names are what S3 and the SDK usually report. They are not defined in this repository, so treat the table as a guide.

The server logs a warning for every failure with the bucket or key and the full error (in the logs only, never in the response).

---

## 11. Permissions the identity needs

The code needs exactly two permissions on the bucket:

| Code path | S3 action needed | On what |
|---|---|---|
| `ListObjectsV2` (list, ping) | `s3:ListBucket` | the bucket |
| `GetObject` | `s3:GetObject` | objects under the prefix |

For illustration, the smallest policy that covers what the code does would look like this. **This is an example of the minimum the code needs, not the policy that actually exists on your bucket, which I cannot see.**

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::paymentus-web-sdk-e2e-reports",
      "Condition": { "StringLike": { "s3:prefix": ["e2e/*"] } }
    },
    {
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::paymentus-web-sdk-e2e-reports/e2e/*"
    }
  ]
}
```

Read-only is enforced by the code (no write commands exist), and ideally also by the role's policy.

---

## 12. Safety limits built into the code

| Protection | Where | What it prevents |
|---|---|---|
| Branch and build validated against a strict pattern before building a key | `run-id.ts` `isValidRunKey`, re-checked in `getReport` | A crafted run id such as `../..` reaching S3 as a key |
| The object key is always `prefix + branch + / + build + /report.json` | `s3-repository.ts` | Reading any file other than a `report.json` under the prefix |
| 10 MB size limit, stream destroyed when exceeded | `getReport` | A huge object filling the server's memory |
| Only the error **name** is returned to clients | `storageUnavailable` | Leaking ARNs, account ids or messages |
| Read commands only | imports in `s3-repository.ts` | Any change to the bucket |
| Credentials never in code | `api.ts` | Secrets in the repository |

---

## 13. When S3 is not used at all

If `ENVIRONMENT` in `settings.ts` is `"local"`, `api.ts` builds a `LocalReportRepository` instead. No `S3Client` is created, no AWS credentials are needed, and the three sample files in `dev/samples/` are read from disk. The `/status` endpoint then reports `{ source: "local", reachable: true }`.

The standalone dev server (`npm run dev:operator`) picks its own source: samples by default, S3 when started with `REPORT_SOURCE=s3`.

---

## 14. Testing S3 access by hand

If the dashboard shows a storage error, reproduce it outside the app. These are standard AWS CLI commands using the **default** bucket, region and prefix. Replace `<profile>` with your own.

```bash
# 1. Which identity am I?  (CredentialsProviderError means this fails)
aws sts get-caller-identity --profile <profile>

# 2. Can I list the folder?  (this is exactly what the app does first)
aws s3 ls s3://paymentus-web-sdk-e2e-reports/e2e/ --region us-west-2 --profile <profile>

# 3. Can I read one report?  (this is what GetObject does)
aws s3 cp s3://paymentus-web-sdk-e2e-reports/e2e/dev/102/report.json - --region us-west-2 --profile <profile>
```

| Result | Meaning |
|---|---|
| Step 1 fails | No usable credentials. Fix the login first |
| Step 1 works, step 2 says `AccessDenied` | The identity cannot list. Needs `s3:ListBucket` |
| Step 2 works, step 3 says `AccessDenied` | The identity cannot read. Needs `s3:GetObject` |
| Step 2 says `NoSuchBucket` | Wrong bucket name or account |
| All three work but the dashboard still fails | The server's identity differs from yours. Check the pod's role |

---

## 15. Cost and performance notes

- **No cache.** Every request that needs the run list calls `ListObjectsV2` again. A bucket with many objects under `e2e/` makes each request slower and more expensive.
- **Unlimited parallel downloads per request.** `Promise.all` starts every `GetObject` at once. The default page is 30, so that is up to 30 at a time. A `mode` or `status` filter reads every report on the branch.
- **Report size matters.** Each downloaded report is held in memory as text and then as parsed JSON until the response is sent.
- **Ordering uses upload time** (`LastModified`), so re-uploading an old build moves it to the top.

---

## 16. Quick reference: where to change what

| I want to change... | Edit |
|---|---|
| The bucket, region or prefix for good | `DEFAULT_BUCKET`, `DEFAULT_REGION`, `DEFAULT_PREFIX` in `settings.ts` |
| The bucket, region or prefix from the host | Pass `operatorReportBucket` / `operatorReportRegion` / `operatorReportPrefix` |
| Use sample files instead of S3 | `ENVIRONMENT` in `settings.ts` set to `"local"` |
| The maximum report size | `maxReportBytes` in `resolveSettings` (`settings.ts`) |
| How runs are listed or reports are read | `reports/s3-repository.ts` |
| How the S3 client is created | `api.ts` (`new S3Client`) |
| What a S3 error looks like to the user | `storageUnavailable` in `s3-repository.ts`, and `HINTS` in the dashboard's `StorageBanner.tsx` |
| Who is allowed to call the API at all | `security/allowed-users.ts` (see `SECURITY-AND-ENDPOINTS.md`) |
