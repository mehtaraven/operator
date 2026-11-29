# 03 · Remaining work

**Status:** Living checklist · **Date:** 2026-11-06 · **Depends on:** [04 Operator module inside developer-portal-ms](04-embedded-in-developer-portal-ms.md)

Tick the boxes (☐ → ☑) as items are finished. This replaces the earlier DevOps request: the backend now ships inside developer-portal-ms,
so **no argo / Helm / Terraform work is needed**. The one possible outside dependency is an AWS permission (section 4).

## 1. Snapshot (2026-11-06)

| Area | State | Evidence |
|---|---|---|
| Operator module in developer-portal-ms (API, guard, dashboard hosting, status endpoint) | ☑ Done and tested | 200 service tests pass, module ≥ 99% line-covered, `tsc` clean, compiled layout unchanged (`dist/src/index.js`) |
| SIT-only guard | ☑ Done and tested | 40+ cases: SIT/localhost allowed; production, look-alikes, missing, malformed blocked |
| Dashboard (restyled like the portal) | ☑ Built | 18 tests pass, production build succeeds. **Never viewed in a browser** |
| Portal "Operator" button | Removed on purpose | People open the direct URL; access is the email allow-list |
| Drone: richer e2e report + upload step fixes | ☑ Written | Reporter not run; YAML parses |
| Drone: dashboard build in the developer-portal image | ☑ Written | Not run in Drone |
| paymentus-web-sdk cleanup | ☑ Drone service-image steps removed | The old `pixel-operator-ms/` folder is still on disk (see below) |
| Anything running in SIT | ☐ Not started | Needs the merge and a normal deploy |

## 2. Order of operations

```mermaid
flowchart LR
  A["1. Check it locally<br/>(UI + gateway)"] --> B["2. Remove the real token<br/>from .npmrc files"]
  B --> C["3. Commit + PR<br/>(no unrelated files)"]
  C --> D["4. Merge: Drone builds<br/>the portal image + dashboard"]
  D --> E["5. Normal SIT deploy"]
  E --> F["6. Open /reports/status<br/>as staff"]
  F -->|"reachable: true"| G["7. Done: use the dashboard"]
  F -->|"AccessDenied / no credentials"| H["bucket-side grant<br/>(doc 04, section 7)"] --> F
```

## 3. Your checklist

| ☐ | Task | How |
|---|---|---|
| ☐ | Stop the old standalone service so port 7575 is free | Ctrl+C in the terminal running `pixel-operator-ms`; then the old `paymentus-web-sdk/pixel-operator-ms/` folder can be deleted (it was never committed; its code now lives in this module) |
| ☐ | Look at the new dashboard | `cd developer-portal/services/developer-portal-ms && npm run dev:operator` (sample data, port 7575), then `cd apps/operator-dashboard && npm run dev` → http://localhost:4100/operator/home/ . Send a screenshot for tweaks |
| ☐ | Check the module inside the full service | Restart developer-portal-ms (`npm run dev`, port 7373) so it loads the module, then open `http://localhost:7373/operator/home/` (development mode needs no login) |
| ☐ | Check the richer e2e report | `cd paymentus-web-sdk/packages/pixels && npm run test:e2e:mock`, open `test/e2e/reports/report.json`: it must contain `tests`, and on a failure `snippet`, `stack`, `attempts` |
| ☐ | Real S3 check with your own role | `cd developer-portal/services/developer-portal-ms && AWS_PROFILE=<your-profile> REPORT_SOURCE=s3 npm run dev:operator`, then open `http://localhost:7575/developer-portal/api/operator/reports/status` and the dashboard |
| ☐ | **Remove the real token from `.npmrc` before committing** | `apps/operator-dashboard/.npmrc` holds a CodeArtifact token; put back the `_authToken=${CODEARTIFACT_AUTH_TOKEN}` lines |
| ☐ | Commit both lockfiles | `services/developer-portal-ms/package-lock.json` (AWS SDK added; six shared `@smithy/*` packages bumped, four removed) and `apps/operator-dashboard/package-lock.json` |
| ☐ | Keep unrelated changes out of the commits | web-sdk: `.vscode/launch.json`, `web-sdk-ms/*`, `packages/pixels/test/e2e/index.html`, `packages/pixels/.npmrc`, `packages/pixels/package-lock.json`. developer-portal: `apps/portal/chat context/` |
| ☐ | Branches | developer-portal work on a new branch off `release/dev` (now on `feature/DP-185-...`); web-sdk work on the PSDK-917 branch |
| ☐ | Remove every `# TEMPORARY (PSDK-917 testing)` line before merging to `dev` | web-sdk `.drone-k8s.yml`: e2e steps, upload step, `trigger.branch` |
| ☐ | Drop `stash@{7}` once everything is committed | It holds the old backend and an old hardcoded token |
| ☐ | Review and scans | Peer review, security scan and the normal SDLC (org policy) |

## 4. After the first SIT deploy

| ☐ | Check | Expected |
|---|---|---|
| ☐ | Open `https://devportal-sit.paymentus.io/operator/home/` as a person on the allow-list | The dashboard loads |
| ☐ | Open `.../developer-portal/api/operator/reports/status` | `{"reachable": true, ...}`. If `AccessDenied` or `CredentialsProviderError`: the pod cannot read the bucket, see doc 04 section 7 |
| ☐ | Open the same URL signed in as a `@paymentus.com` user who is NOT on the allow-list | 403 |
| ☐ | Open production `/operator/home/` | 404 |
| ☐ | Open the portal as an allowed user | No Operator link anywhere (removed on purpose) |

## 5. What is no longer needed

| Earlier requirement | Now |
|---|---|
| ECR repository `paymentus-pixel-operator-ms` | Not needed (no new image) |
| Helm values file, Argo application, replica and image-tag keys | Not needed |
| ServiceAccount + IAM role (IRSA) for a new pod | Not needed. Only the **existing** pod's S3 read permission matters (section 4, doc 04 section 7) |
| `pixel-operator-ms-url` in the SIT values | Not needed: enablement is hard-coded by host |
| Service token / TLS / probes | Not needed (in-process) |
| Cloudflare access rule | Optional extra layer for `/operator/*` |

## 6. Team decisions

| ☐ | Decision | Notes |
|---|---|---|
| ☐ | Add a Cloudflare rule on `/operator/*` and `/developer-portal/api/operator/*` | The staff check already protects it; this adds a network layer |
| ☐ | Confirm which release serves `developer.paymentus.io` | SIT's values list it as a second ingress host |
| ☐ | Keep the email allow-list (`allowed-emails.ts`) long term, or move to an Auth0 role | Currently the main in-app protection; changing it is a PR plus a SIT deploy |

## 7. Future work (not needed for go-live)

- LLM failure analysis on the dashboard side (its own design doc, 05, and a new feature folder on each side).
- Scheduled jobs reusing the same services; S3 lifecycle rule (for example 90 days); `summary.json` per run if the list gets slow.
- Extract the module into its own service if it outgrows the portal (doc 04 section 12).

## 8. Done means

☐ Staff can open the SIT dashboard and nobody else can · ☐ run list, run detail and trends show the latest Drone build with all tests, code frames and stacks ·
☐ production returns 404 for `/operator/*` · ☐ the checklists above are fully ticked.
