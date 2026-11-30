# Configuration Reference

Everything you can configure in operator-ms, where it comes from, and what the defaults are.

---

## How configuration works

The host portal (`developer-portal-ms`) calls `registerOperator(app, options)` once at startup. All configuration is passed through that `options` object — there are no environment variables read directly by operator-ms, and there is no config file.

Inside `registerOperator`, the options are passed to `resolveSettings()` which validates them and applies defaults. If anything is invalid, the module logs the error and **disables itself** instead of crashing the portal.

---

## All configuration options

These are the fields of `OperatorHostOptions` (the object you pass to `registerOperator`):

### Required

| Option | Type | What it does |
|--------|------|-------------|
| `uiBuildPath` | `string` | Folder that contains `operator/build/` (the built React dashboard). Set by the portal to its own build output directory. |
| `development` | `boolean` | When `true`: no Auth0 session required (mirrors the portal's own dev mode). Local development only. It does not change where reports come from (see "The ENVIRONMENT switch" below). |

### Optional — Auth0 / environment

| Option | Type | Default | What it does |
|--------|------|---------|-------------|
| `auth0BaseUrl` | `string \| null` | — | The portal's own public base URL (e.g. `https://devportal-sit.paymentus.io`). The hostname is extracted and checked against the allowed-host list. If missing or not on the list, the whole module is disabled. |

### Optional — S3 settings

Where reports come from (S3 or sample files) is **not** an option. It is the `ENVIRONMENT` constant in `settings.ts`, explained in the next section.

| Option | Type | Default | What it does |
|--------|------|---------|-------------|
| `operatorReportSource` | `string` | — | **Ignored.** Still accepted so an options object the host already builds keeps compiling. Safe to delete once the host stops passing it. |
| `operatorReportBucket` | `string` | `"paymentus-web-sdk-e2e-reports"` | The S3 bucket name where Drone uploads reports. |
| `operatorReportRegion` | `string` | `"us-west-2"` | AWS region of the bucket. |
| `operatorReportPrefix` | `string` | `"e2e/"` | The S3 key prefix under which reports are stored. Must end with `/`. |

### Optional — access control

| Option | Type | Default | What it does |
|--------|------|---------|-------------|
| `allowedEmails` | `readonly string[]` | `OPERATOR_ALLOWED_EMAILS` from `security/allowed-users.ts` | The list of email addresses that may use the dashboard. Usually left as the default (edit the source file instead). Tests pass their own list here. |

---

## The hardcoded values (not configurable via options)

These are fixed in code and can only be changed by editing the source files directly:

| Value | Location | Current value | What it controls |
|-------|----------|--------------|-----------------|
| Allowed emails | `security/allowed-users.ts` | 4 addresses | Who can log in to the dashboard |
| Allowed hosts | `security/environment.ts` | `devportal-sit.paymentus.io`, `localhost`, `127.0.0.1` | Which environments the dashboard can run in |
| API path | `api.ts` | `/developer-portal/api/operator` | URL where the JSON API is mounted |
| UI path | `router.ts` | `/operator/home` | URL where the React dashboard is served |
| Max report size | `settings.ts` | `10 MB` | Reports larger than this are skipped |

---

## Validation rules for S3 settings

If you pass custom S3 settings, these patterns are enforced. An invalid value disables the module (logs the error, does not crash):

| Setting | Rule | Example valid value |
|---------|------|-------------------|
| `operatorReportBucket` | Lowercase letters, numbers, dots, hyphens; 3–63 chars | `my-reports-bucket` |
| `operatorReportRegion` | AWS region format | `us-east-1`, `eu-west-2` |
| `operatorReportPrefix` | One or more `segment/` parts, must end with `/` | `e2e/`, `reports/e2e/` |

---

## The ENVIRONMENT switch (SIT or local)

Where the reports are read from is decided by **one constant** at the top of `settings.ts`:

```typescript
const ENVIRONMENT: "SIT" | "local" = "SIT";
```

| Value | Reads reports from | Needs AWS access |
|-------|--------------------|------------------|
| `"SIT"` (default) | The real S3 bucket | Yes |
| `"local"` | The sample files in `dev/samples/` | No |

**To test locally:** change `"SIT"` to `"local"`, restart, and change it back before you commit.

It is a constant in the source, not an environment variable, so there is nothing to set on the SIT deployment: the default is already right.

Running the portal on your machine with the default `"SIT"` reads the real bucket, so it needs AWS credentials. Without them the dashboard shows the red "Cannot read the e2e reports" banner with a reason such as `CredentialsProviderError`. Switch to `"local"` to avoid that.

### The standalone dev server is separate

`npm run dev:operator` (`dev/server.ts`) always reads the sample files and ignores the `ENVIRONMENT` constant. To make it read the real bucket instead:

```bash
REPORT_SOURCE=s3 AWS_PROFILE=your-profile npm run dev:operator
```

Your AWS profile must have read access to the bucket.

---

## Where defaults come from

The defaults in `settings.ts` match the values the Drone pipeline uses when it uploads reports. As long as the pipeline hasn't changed its bucket/prefix, the defaults will work and you don't need to configure anything for SIT.

```typescript
// From settings.ts
const DEFAULT_BUCKET = "paymentus-web-sdk-e2e-reports";
const DEFAULT_REGION = "us-west-2";
const DEFAULT_PREFIX = "e2e/";
```
