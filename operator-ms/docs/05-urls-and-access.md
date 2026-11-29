# 05 · URLs and access

**Status:** Implemented (not yet run in SIT) · **Date:** 2026-11-11 · **Supersedes:** the "Operator button" parts of 01 and 02, and the "any verified `@paymentus.com` email" rule

## Summary

The operator dashboard has **one link to share**, and it is **not linked from the developer portal**:

> **https://devportal-sit.paymentus.io/operator/home/**

Visitors sign in through the portal's normal login, and only people on an email allow-list get in. It works in SIT (and on a developer's machine), and nowhere else.

## Context / Why

Decision in Slack (Eliot Gelernter, Anand Pratap Singh, 2026-11-10):

- No link, even a hidden one, in the consumer-facing developer portal: people could get nervous about it. Share a direct link instead.
- Do not let every Paymentus employee in. Keep an allow-list of emails.

## URLs

| What | URL | Notes |
|---|---|---|
| Dashboard (share this) | `https://devportal-sit.paymentus.io/operator/home/` | SIT only |
| API the dashboard calls | `https://devportal-sit.paymentus.io/developer-portal/api/operator/reports/...` | Same host, same login session; read-only |
| Storage check (after a deploy) | `.../developer-portal/api/operator/reports/status` | Says whether the pod can read the S3 bucket, and the error name if not |
| Local, dashboard dev server | `http://localhost:4100/operator/home/` | See [06 · Run it locally](06-run-locally.md) |
| Production | none | The module is not registered, so nothing is served |

API routes under `/developer-portal/api/operator/reports`: `/runs`, `/runs/:id`, `/trends`, `/branches`, `/status`.

## How access is decided

```mermaid
flowchart TD
  A[Request to /operator/home/* or the API] --> B{Environment allowed?<br/>SIT host, localhost, 127.0.0.1}
  B -- no --> N[Not registered: nothing is served]
  B -- yes --> C{Signed in with a<br/>developer-portal session?}
  C -- "no, a page" --> L[Redirect to /login, then back]
  C -- "no, script or API" --> U[401]
  C -- yes --> D{Email verified, ends with @paymentus.com,<br/>AND on the allow-list?}
  D -- no --> F[403]
  D -- yes --> M{API call: GET or HEAD?}
  M -- no --> P[405 read-only]
  M -- yes --> OK[Served]
```

1. **Environment** is hard-coded in `environment.ts`: the service's own `--auth0-base-url` host must be exactly `devportal-sit.paymentus.io`, `localhost` or `127.0.0.1`. Anything else (production, look-alike hosts, a missing value) registers nothing.
2. **Login** is the portal's Auth0 session. There is no separate login for the dashboard.
3. **Allow-list** is `OPERATOR_ALLOWED_EMAILS` in `allowed-emails.ts`. A user must have `email_verified === true`, an email on `@paymentus.com`, and be on the list (case does not matter).
4. **Read-only:** the API refuses every method except GET and HEAD.

In local development mode the login and allow-list checks are skipped, as in the rest of the portal.

## Who is on the list, and how to change it

- Edit `OPERATOR_ALLOWED_EMAILS` in `modules/operator-ms/allowed-emails.ts`, open a PR, and deploy to SIT. There is no deployment setting for it, so no argo, Helm or Terraform change.
- Emails only, no secrets.
- An empty list admits nobody. A malformed entry leaves the module disabled and logs an error (the portal keeps running).
- Someone removed from the list gets a 403 on their next request after the deploy.

## Decisions

| # | Decision | Why |
|---|---|---|
| D1 | No link or button in the portal; no `operatorDashboard` flag on `GET /user` | Requested by Eliot; also removes code that existed only to feed the button |
| D2 | Allow-list in a committed file | No infra work, reviewed in a PR, git history shows who changed access |
| D3 | Keep the `@paymentus.com` and verified-email checks on top of the list | A typo or a non-company address in the list can never grant access |
| D4 | Keep the hard-coded SIT guard | Production cannot expose it by accident |

## Risks / open questions

- Not verified: that SIT's Auth0 session carries `email_verified: true`. If it does not, everyone gets 403.
- Not verified: the SIT URL itself, and the S3 read permission of the SIT pod (use `/reports/status`).
- The list is in the repo, so every change needs a deploy. If that becomes a burden, an Auth0 role is the next step.
- The production behaviour (nothing served) is by construction and covered by unit tests, but has not been tested against the real production host.
