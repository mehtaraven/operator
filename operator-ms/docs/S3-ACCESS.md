# How operator-ms Reads from S3

This document explains how the backend connects to AWS S3, what it reads, and how credentials work.

> For the complete picture (configuration, the exact calls per endpoint, error names, permissions, and mermaid diagrams), read [`S3-FLOW.md`](S3-FLOW.md). This file is the short version.

---

## What is stored in S3

Every time the Drone CI pipeline runs the Playwright e2e tests, it uploads one file:

```
s3://<bucket>/<prefix><branch>/<buildNumber>/report.json
```

**Example with the defaults:**
```
s3://paymentus-web-sdk-e2e-reports/e2e/feature/my-branch/42/report.json
s3://paymentus-web-sdk-e2e-reports/e2e/dev/105/report.json
```

That `report.json` file contains all the test results — which tests passed, which failed, failure details, timing, etc.

---

## How operator-ms reads it

The file `reports/s3-repository.ts` does all S3 access. It uses the official AWS SDK (`@aws-sdk/client-s3`). There are only two S3 operations:

### 1. `ListObjectsV2` — getting the list of runs

When a user opens the dashboard, the backend first does a `ListObjectsV2` call to get all the keys in the bucket under the configured prefix. This is **cheap** — it only returns key names and timestamps, not file contents.

```
ListObjectsV2 { Bucket: "paymentus-web-sdk-e2e-reports", Prefix: "e2e/" }
```

If there are more than 1000 objects (S3's page limit), the code loops using the `NextContinuationToken` until it has the full list. Each key is parsed to extract the branch name and build number.

### 2. `GetObject` — reading a report

When a user opens a specific run's detail page, or when the backend needs to filter by mode/status, it calls `GetObject` to download the actual `report.json` file content.

```
GetObject { Bucket: "paymentus-web-sdk-e2e-reports", Key: "e2e/dev/105/report.json" }
```

The file is read as a UTF-8 string, then parsed and validated. Reports larger than 10MB are skipped (a safety limit — no real report should ever be that large).

### The `/status` endpoint

The `/status` endpoint calls `ListObjectsV2` with `MaxKeys: 1` — just enough to prove that credentials, the bucket name, and the prefix are all working. This is what the dashboard's warning banner uses to tell you if S3 is misconfigured.

---

## AWS credentials — how they work

**No static AWS keys are ever used.** The `S3Client` is created with just a region:

```typescript
new S3Client({ region: settings.s3.region })
```

The AWS SDK then uses its **default credential chain** to find credentials automatically. It tries several sources and uses the first one that works. The exact order is defined by the SDK, not by this code, so the table below lists the sources without promising an order:

| Source | Used when |
|--------|-----------|
| Environment variables (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`) | Rarely |
| A profile: `AWS_PROFILE` and the `~/.aws` files (including SSO) | Local development |
| A web identity token (`AWS_ROLE_ARN` and `AWS_WEB_IDENTITY_TOKEN_FILE`), which is **IRSA** | Running in Kubernetes (SIT cluster) |
| Instance or container role | Running directly on EC2 or ECS |

**In the SIT cluster:** The portal's Kubernetes pod has an IAM role attached to it via IRSA. The role has read-only permissions to the reports bucket. No keys to rotate, no secrets to manage.

**On your local machine:** your AWS profile must have read access to the bucket. Then either:

- run the standalone dev server against the real bucket: `AWS_PROFILE=<your-profile> REPORT_SOURCE=s3 npm run dev:operator` (without `REPORT_SOURCE=s3` it reads the sample files), or
- run the full portal. It reads S3 whenever the `ENVIRONMENT` constant in `settings.ts` is `"SIT"` (the default). Set it to `"local"` to use the samples instead and skip AWS entirely.

---

## What happens when S3 is unreachable

The code never crashes the whole server when S3 is down. Instead:

- **Listing fails** → the API returns a 503 with the short error name (e.g. `AccessDenied`, `NoSuchBucket`, `CredentialsProviderError`)
- **A report is missing, too large or not a valid report** → that run is counted as "skipped" and the rest of the page still loads
- **A report read fails with a real S3 error** (for example `AccessDenied`) → the whole request fails with a 503, because the downloads run together
- **Dashboard `/status` endpoint** → returns `{ reachable: false, reason: "AccessDenied" }` and the banner shows a plain-English explanation

The error name in the response is always a short identifier (like `AccessDenied`) — never a full error message, ARN, or anything that could leak internal details.

---

## S3 key format

The expected key format is:

```
<prefix><branch>/<buildNumber>/report.json
```

Where:
- `<prefix>` ends with `/` (e.g. `e2e/`)
- `<branch>` can contain `/` for sub-paths (e.g. `feature/my-branch`)
- `<buildNumber>` is numeric only (Drone's build number, e.g. `42`)

Keys that don't match this format (wrong structure, invalid branch name, etc.) are silently ignored. The code logs a warning count if any are found.
