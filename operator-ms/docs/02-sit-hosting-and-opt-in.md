# 02 · SIT hosting, gateway opt-in, and running on the cluster chart

**Status:** Partly superseded by [04](04-embedded-in-developer-portal-ms.md) · **Date:** 2026-11-06 · **Refines:** [01 Operator platform](01-operator-platform.md)

> **Partly superseded by [04 · Operator module inside developer-portal-ms](04-embedded-in-developer-portal-ms.md).** The backend no longer runs as a separate `pixel-operator-ms` service: it is a self-contained module inside developer-portal-ms (`services/developer-portal-ms/modules/operator-ms/`). Everything in this document about the standalone service (its own pod, HTTPS, probes, service token / auth modes, `pixel-operator-ms-url`, the Helm/Argo/DevOps steps) is **historical**. Still valid: the problem and goals, the dashboard design, the API behaviour, the gateway rules (login, staff, read-only), the SIT-only goal, the security layers. The portal's Operator button was **removed** and access is now an email allow-list (doc 04, section 6a).


## 1. Summary

The operator dashboard is an **internal Web SDK team tool**. It is hosted only in **developer-portal SIT**, reached
through Cloudflare/VPN, and **never in production**. This document records how that is enforced and what was needed to
run `pixel-operator-ms` on the cluster's standard Helm chart:

- The gateway (developer-portal-ms) serves `/operator/*` **only when `--pixel-operator-ms-url` is set**. Only the SIT values
  file sets it, so the production portal returns 404 for those paths.
- `pixel-operator-ms` accepts the chart's start-up flags (`--port`, `--ssl-key`, `--ssl-cert`), serves **HTTPS**, answers the
  chart's probe at **`/alive`**, and trusts its callers by **network** (ClusterIP only), like the other internal services.
- The Auth0 login and `@paymentus.com` staff check stay as a second layer behind Cloudflare/VPN.
- There is no link in the portal. People open the direct URL; only people on the allow-list get in (doc 04, section 6a). (§5b below is historical.)

### Origin (team discussion)
| Who | Point |
|---|---|
| Eliot | Push the per-build e2e data to an external store and build a dashboard; consider LLM analysis of failures. |
| Raven | Drone already writes `report.json` per build; add a pipeline step to upload it (S3); a dashboard reads it. |
| Eliot | LLM analysis: **not** in the Drone pipeline (dashboard side). New S3 bucket; new dashboard. |
| Anand | Build "pixels operator ms" (React app + node ms) for automation, housekeeping and reporting; full control, little UX overhead. |
| Anand / Eliot | Host on **dev portal SIT**, limit access via VPN / **Cloudflare**; Vercel rejected for internal tools. |

## 2. Goals, non-goals and decisions

**Goals:** only SIT exposes the tool; the production portal is unaffected; the service runs on the existing chart without
special-casing; access is limited by network *and* identity; nothing new to remember per environment except one flag.

**Non-goals:** production hosting; editing the infra repos (argo, terraform-helm) from this change; LLM analysis (future, §13).

| # | Decision | Why | Alternatives rejected |
|---|---|---|---|
| D1 | Gateway feature is **opt-in** via `--pixel-operator-ms-url` (no default) | One image serves SIT and prod; the flag lives in the SIT values file only, so prod cannot expose it by accident | Always on, gated by staff check only (reachable on the public portal, error pages) |
| D2 | **Keep** Auth0 login + `@paymentus.com` staff check | Defence in depth: today's Cloudflare Terraform does not cover the SIT root host (§12) | Cloudflare/VPN only |
| D3 | Service-to-service trust is **network-only** (`OPERATOR_AUTH=network`) | The chart can't inject secrets into a non-`@pmf` service except in plain text; matches pixel-config-ms and peers | Plain-text token in values (secret in git); Vault client in the service (more code, unknown paths) |
| D4 | Service speaks **HTTPS** and reads **CLI flags** from the chart | `ns-chart` passes `--port/--ssl-key/--ssl-cert`, probes `GET /alive` over HTTPS, and peers call `https://<name>.pmt.svc` | Overriding the chart (probe scheme is hard-coded HTTPS) |
| D5 | Infra changes are **documented, not committed** here | argo/terraform-helm are DevOps-owned, on `project/devportal`, and hold plaintext secrets | Editing them from this change |

## 3. System context

```mermaid
flowchart LR
  Drone[Drone e2e run<br/>paymentus-web-sdk] -->|"upload-e2e-reports<br/>report.json per build"| S3[(S3<br/>paymentus-web-sdk-e2e-reports<br/>e2e/&lt;branch&gt;/&lt;build&gt;/)]
  Staff([Web SDK team member]) -->|"VPN / Cloudflare Access"| GW
  subgraph SIT["developer-portal SIT cluster (namespace pmt)"]
    GW["developer-portal-ms (gateway)<br/>Auth0 login + staff check<br/>opt-in: --pixel-operator-ms-url"]
    UI[["operator-dashboard (static)<br/>/operator/home/"]]
    OPS["pixel-operator-ms<br/>ClusterIP · HTTPS · /alive<br/>OPERATOR_AUTH=network"]
    GW --- UI
    GW -->|"GET /developer-portal/api/operator/*<br/>→ /operator/v1/*"| OPS
  end
  OPS -->|"IRSA · read-only"| S3
  Prod["developer.paymentus.io<br/>(production portal)"] -. "flag not set → /operator/* 404" .-x GW
```

## 4. Request flow

```mermaid
sequenceDiagram
  autonumber
  actor U as Staff browser
  participant CF as Cloudflare / VPN
  participant GW as developer-portal-ms
  participant OPS as pixel-operator-ms
  participant S3 as S3 (e2e reports)

  U->>CF: GET devportal-sit.paymentus.io/operator/home/
  CF->>GW: allowed network only
  GW->>GW: signed in? verified @paymentus.com?
  GW-->>U: index.html + assets (static)
  U->>GW: GET /developer-portal/api/operator/reports/runs?branch=dev
  GW->>GW: GET/HEAD only · strip Cookie/Authorization
  GW->>OPS: GET https://pmt-pixel-operator-ms.pmt.svc/operator/v1/reports/runs?branch=dev
  OPS->>OPS: validate query · listing cache (30 s, single-flight)
  OPS->>S3: ListObjectsV2 (only on cache miss)
  OPS->>S3: GetObject × page size (LRU, bounded parallelism)
  OPS-->>GW: 200 { runs, nextCursor, skipped }
  GW-->>U: 200 JSON

  alt not signed in
    GW-->>U: 401 (API) / 302 to /login (page)
  else signed in, not staff
    GW-->>U: 403
  else non-GET
    GW-->>U: 405 Allow: GET, HEAD
  else pixel-operator-ms down
    GW-->>U: 502 generic message (no host/port leaked)
  else S3 unavailable, no cached listing
    OPS-->>GW: 503 + Retry-After
  end
```

## 5. Environments and the opt-in switch

```mermaid
flowchart TD
  A[developer-portal-ms starts] --> B{"--pixel-operator-ms-url set?"}
  B -- "no / blank<br/>(production values file)" --> C["operator routes NOT registered<br/>/operator/* and /developer-portal/api/operator/* → 404"]
  B -- "yes<br/>(SIT values file, local dev config)" --> D[register UI + API proxy]
  D --> E{request}
  E -->|not signed in| F["401 / redirect to login"]
  E -->|signed in, not staff| G[403]
  E -->|staff, non-GET| H[405]
  E -->|staff, GET| I[proxy to pixel-operator-ms]
```

| Environment | developer-portal-ms values file | `pixel-operator-ms-url` | Result |
|---|---|---|---|
| Local dev | `services/developer-portal-ms/dev/devConfig.ts` | `http://localhost:7575/` | Enabled, dev mode skips Auth0 |
| **SIT** | terraform-helm `k8s/charts/pmf-ms-stack/values-pmf-developer-portal-ms.yaml` (`project/devportal`), `extraArgs` | `https://pmt-pixel-operator-ms.pmt.svc/` | **Enabled** |
| Production | terraform-helm `k8s/charts/pmt-ms-stack/values-developer-portal-ms.yaml` | *(absent)* | **Disabled: 404** |

The chart turns every `extraArgs` key into a `--key=value` start-up flag, so adding one line to the SIT file is the whole
switch. Code: `registerOperatorIfConfigured()` in `services/developer-portal-ms/src/operator.ts`.

## 5b. Portal entry point (removed)

The top-bar "Operator" button, the `operatorDashboard` field on `GET /user` and everything behind them were **removed**: the consumer-facing portal no longer
mentions the dashboard at all. People open `https://devportal-sit.paymentus.io/operator/home/` directly, sign in through the portal login, and are admitted only if
their email is on the allow-list (doc 04, section 6a). The dev proxy in `docusaurus.config.js` that sends `/operator/home` to `OPERATOR_DASHBOARD_URL` stays for local development.

## 6. pixel-operator-ms start-up

```mermaid
flowchart TD
  S([node dist/src/main.js ...chart flags]) --> P["parseCliArgs: --port --ssl-key --ssl-cert<br/>(--app-name, --vault-* ... ignored)"]
  P --> M["merge: CLI flag > env var > default"]
  M --> V{all values valid?}
  V -- no --> X["log every problem · exit 1"]
  V -- yes --> T{"ssl key AND cert?"}
  T -- "yes (cluster)" --> HS[HTTPS server]
  T -- "no (local dev)" --> HP[HTTP server]
  T -- "only one" --> X
  HS --> Q{caller trust}
  HP --> Q
  Q -- "OPERATOR_SERVICE_TOKEN set" --> R["auth=token: require x-operator-token"]
  Q -- "OPERATOR_AUTH=network" --> N["auth=network: trust ClusterIP callers<br/>(warning logged)"]
  Q -- "production and neither" --> X
```

| Setting | Source in cluster | Value (SIT) |
|---|---|---|
| Port | chart `--port` (from `pod.port`) | `7575` |
| TLS key / cert | chart `--ssl-key` / `--ssl-cert` (`tlsArgs`, mounted at `/certs`) | `/certs/ms.key`, `/certs/ms.crt` |
| `NODE_ENV` | `pod.env` | `production` |
| `OPERATOR_AUTH` | `pod.env` | `network` |
| `S3_BUCKET`, `AWS_REGION` | `pod.env` | `paymentus-web-sdk-e2e-reports`, `us-west-2` |
| AWS credentials | IRSA service account | read-only role (§10) |

`SSL_CERT_FILE` is deliberately **not** used for the server certificate: the chart sets it to the cluster CA for outbound
trust. The service uses `TLS_KEY_FILE` / `TLS_CERT_FILE` as env fallbacks instead.

## 7. Cluster topology and probes

```mermaid
flowchart LR
  subgraph pmt[namespace pmt]
    subgraph gwpod[developer-portal-ms pod]
      GWC["node dist/src/index.js<br/>--pixel-operator-ms-url=https://pmt-pixel-operator-ms.pmt.svc/"]
    end
    SVC{{"Service pmt-pixel-operator-ms<br/>ClusterIP :443 → 7575"}}
    subgraph opspod[pixel-operator-ms pod]
      OPC["node dist/src/main.js --port=7575<br/>--ssl-key=/certs/ms.key --ssl-cert=/certs/ms.crt"]
      CERTS[("/certs (chart Secret)")]
      OPC --- CERTS
    end
    KUBE[kubelet] -. "liveness + readiness<br/>HTTPS GET /alive" .-> OPC
    GWC -->|HTTPS| SVC --> OPC
  end
  OPC -->|IRSA| S3[(S3)]
  NOING["no Ingress · no nginx location"]:::muted
  classDef muted fill:#eee,stroke:#bbb,color:#666
```

- Peers call each other at `https://<fullnameOverride>.pmt.svc`; the chart sets `NODE_EXTRA_CA_CERTS` so the gateway trusts the cluster CA.
- Label `pmt-svc-upstream: pmt-pixel-operator-ms` matches the Calico egress policies (Calico is disabled in SIT today; the label is ready for when it is enabled).
- `/ready` (storage reachable) stays available for manual checks; the chart uses one probe path for both probes, so `/alive` serves both.

## 8. Security layers

```
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │ 1. Cloudflare Access / VPN        stops: anyone off the corporate network      │
 │ ┌──────────────────────────────────────────────────────────────────────────┐ │
 │ │ 2. Opt-in flag (SIT only)       stops: exposure on the production portal   │ │
 │ │ ┌──────────────────────────────────────────────────────────────────────┐ │ │
 │ │ │ 3. Auth0 session               stops: anonymous users                  │ │ │
 │ │ │ ┌──────────────────────────────────────────────────────────────────┐ │ │ │
 │ │ │ │ 4. Staff check                stops: non-@paymentus.com / unverified│ │ │ │
 │ │ │ │ ┌──────────────────────────────────────────────────────────────┐ │ │ │ │
 │ │ │ │ │ 5. Gateway proxy rules      stops: writes (405), cookie/token  │ │ │ │ │
 │ │ │ │ │                             leakage upstream, error details    │ │ │ │ │
 │ │ │ │ │ ┌──────────────────────────────────────────────────────────┐ │ │ │ │ │
 │ │ │ │ │ │ 6. ClusterIP only, no CORS stops: direct calls from outside│ │ │ │ │ │
 │ │ │ │ │ │ ┌──────────────────────────────────────────────────────┐ │ │ │ │ │ │
 │ │ │ │ │ │ │ 7. Input validation      stops: path/key traversal,    │ │ │ │ │ │ │
 │ │ │ │ │ │ │    + read-only IAM       oversized input, any S3 write │ │ │ │ │ │ │
 │ │ │ │ │ │ └──────────────────────────────────────────────────────┘ │ │ │ │ │ │
 │ │ │ │ │ └──────────────────────────────────────────────────────────┘ │ │ │ │ │
 │ │ │ │ └──────────────────────────────────────────────────────────────┘ │ │ │ │
 │ │ │ └──────────────────────────────────────────────────────────────────┘ │ │ │
 │ │ └──────────────────────────────────────────────────────────────────────┘ │ │
 │ └──────────────────────────────────────────────────────────────────────────┘ │
 └──────────────────────────────────────────────────────────────────────────────┘
```

Token mode (`OPERATOR_AUTH=token`) remains available as an extra layer between 5 and 6 if a secret delivery mechanism
for non-`@pmf` services appears later.

## 9. Code structure

```mermaid
flowchart TD
  subgraph web-sdk["paymentus-web-sdk / pixel-operator-ms"]
    CLI[cliArgs.ts<br/>chart flags] --> CFG[config.ts<br/>validate all · auth · tls]
    CFG --> MAIN["main.ts<br/>wiring · http/https · shutdown"]
    MAIN --> APP["app.ts<br/>/alive /health /ready · auth · errors"]
    APP --> FEAT{{"Feature contract<br/>feature.ts"}}
    FEAT --> REP["reports/<br/>routes → service → repository<br/>(s3 · local · cache)"]
    FEAT -.-> NEXT["future: llm-analysis/, notifications/,<br/>housekeeping/ (same shape)"]
    MAIN -.-> JOB["future: jobs entry point<br/>(K8s CronJob, same services)"]
  end
  subgraph dp["developer-portal"]
    GWT["developer-portal-ms/src/operator.ts<br/>registerOperatorIfConfigured()"]
    DASH["apps/operator-dashboard<br/>features/registry.ts → reports/"]
  end
  DASH -->|"/developer-portal/api/operator/*"| GWT -->|"/operator/v1/*"| APP
```

Adding a feature touches one folder on each side plus one registration line (`buildFeatures()` in `main.ts`,
`features/registry.ts` in the dashboard). Nothing in this document changes that.

## 10. Deployment checklist

Owners are suggestions; status boxes are for the rollout. The live status, the remaining code work and a ready-to-send
version of this list are in [03 · Remaining work](03-remaining-work.md).

| # | Item | Where | Owner | Status |
|---|---|---|---|---|
| 1 | Create ECR repo `paymentus-pixel-operator-ms` (Drone pushes `WEB_SDK_2_<build>`) | AWS / Terraform ECR module | DevOps | ☐ |
| 2 | Values file for the service (snippet A) | terraform-helm `k8s/charts/pmf-ms-stack/values-pmf-pmt-pixel-operator-ms.yaml` (`project/devportal`) | DevOps + Raven | ☐ |
| 3 | Argo Application (snippet B) + SIT keys (snippet C) | argo `module/pmt/templates/pixel-operator-ms.yaml`, `env/devportal-sit/values.yaml` | DevOps | ☐ |
| 4 | IRSA role, read-only (snippet D), attached to the service account | AWS IAM | DevOps | ☐ |
| 5 | **SIT only:** enable the gateway (snippet E) and bump `nsImage.tag.developer_portal_ms` to the new Drone build | terraform-helm SIT developer-portal values; argo SIT values | DevOps + Raven | ☐ |
| 6 | Cloudflare Access policy for `/operator/*` and `/developer-portal/api/operator/*` on `devportal-sit.paymentus.io` | Cloudflare (`terraform/aws/sit2/cloudflare/devportal-sit`) | Anand / DevOps | ☐ |
| 7 | Confirm which release serves `developer.paymentus.io` (§12) | DevOps | DevOps | ☐ |
| 8 | Smoke test in SIT (§11, last row) | SIT | Raven | ☐ |

**Snippet A**: `values-pmf-pmt-pixel-operator-ms.yaml` (modelled on `values-pmf-pmt-pixel-config-ms.yaml`)
```yaml
fullnameOverride: "pmt-pixel-operator-ms"

ingress:
  enabled: false          # internal only; the gateway calls it on pmt.svc

mongoArgs:
  enabled: false          # no database; tlsArgs (chart default enabled) still mounts /certs

pod:
  port: 7575
  labels:
    pmt-svc-upstream: pmt-pixel-operator-ms
  env:
    NODE_ENV: production
    OPERATOR_AUTH: network
    S3_BUCKET: paymentus-web-sdk-e2e-reports
    S3_PREFIX: e2e/
    AWS_REGION: us-west-2

probes:
  path: /alive
  timeoutSeconds: 10

app:
  description: PMT Pixel Operator Ms
  script: dist/src/main.js
# Service account / IRSA annotation: follow whatever the chart supports for other S3 readers (verify with DevOps).
```

**Snippet B**: argo `module/pmt/templates/pixel-operator-ms.yaml`: copy `pixel-config-ms.yaml` and change
`pixel_config_ms` → `pixel_operator_ms`, `paymentus-pixel-config-ms` → `paymentus-pixel-operator-ms`, the valueFile to
`values-pmf-pmt-pixel-operator-ms.yaml`, and **drop** `{{- include "mongo.params" . }}`.

**Snippet C**: argo `env/devportal-sit/values.yaml`
```yaml
replicas:
  pixel_operator_ms: 1
pmtNs:
  nsImage:
    tag:
      pixel_operator_ms: WEB_SDK_2_<build>
```

**Snippet D**: IAM policy for the service account role
```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::paymentus-web-sdk-e2e-reports",
      "Condition": { "StringLike": { "s3:prefix": ["e2e/*"] } } },
    { "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::paymentus-web-sdk-e2e-reports/e2e/*" }
  ]
}
```

**Snippet E**: SIT developer-portal values, `extraArgs` (SIT file only, never the prod file)
```yaml
extraArgs:
  pixel-operator-ms-url: https://pmt-pixel-operator-ms.pmt.svc/
```

## 11. Test plan and results

| Level | What | Result (2026-11-06) |
|---|---|---|
| Unit + API, pixel-operator-ms | `npm test`: config (auth matrix, TLS pair, CLI over env), `parseCliArgs`, HTTPS/HTTP selection, `/alive`, network-trust API, all reports logic | **110 / 110 pass**, coverage 99% lines (gate 80%) |
| Gateway, developer-portal-ms | `tests/operator.spec.ts` + `tests/portal-ui.spec.ts`: opt-in on/off (undefined, empty, blank), no token sent in network mode, auth/staff/405/502, SPA serving | **46 / 46 pass**; `tsc --noEmit` clean |
| Local HTTPS smoke | Self-signed cert; `NODE_ENV=production OPERATOR_AUTH=network ... main.ts --port=7676 --ssl-key=… --ssl-cert=… --app-name=… --vault-url=…` | `https /alive` → 200; plain HTTP rejected; unknown chart flags ignored; fake bucket → clean 503 |
| Local UI | Vite :4100 + service :7575 | Page loads at `/operator/home/` |
| SIT smoke (after §10) | `curl -sk https://pmt-pixel-operator-ms.pmt.svc/alive` from a pod; open `https://devportal-sit.paymentus.io/operator/home/` as staff; as non-staff → 403; prod `/operator/home/` → 404 | ☐ |

Reproduce the HTTPS smoke locally:
```bash
MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -nodes -keyout ms.key -out ms.crt -subj "/CN=localhost" -days 1
NODE_ENV=production OPERATOR_AUTH=network npx ts-node src/main.ts --port=7676 --ssl-key=ms.key --ssl-cert=ms.crt
curl -sk https://localhost:7676/alive        # {"status":"ok"}
```

## 12. Risks and open questions

| Risk | Impact | Mitigation / next step |
|---|---|---|
| SIT values list `hostName2: developer.paymentus.io` as a second ingress host | If that host is served by the SIT release, `/operator/*` is reachable on the public hostname | Cloudflare path rule (§10 item 6) + staff check; DevOps to confirm which release serves it (item 7) |
| Cloudflare Terraform for SIT gates only tool hostnames (grafana, argocd, …), not the root host | Network layer may not apply to `/operator/*` today | Add the Access policy (item 6); staff check remains |
| Network-only trust | Anything that can reach `pmt.svc` can call the read-only API | ClusterIP, no ingress, read-only data; token mode available if secret delivery is solved |
| Chart uses one probe path | Readiness doesn't reflect S3 health | `/alive` keeps pods stable; S3 errors surface as 503 with stale-cache fallback; `/ready` for manual checks |
| `-from-vault-` only works for `@pmf` services | No secret injection for this service | D3; revisit if needed |

## 13. Future work

- **LLM failure analysis** (from the team discussion, dashboard side): a new `llm-analysis/` feature in the service that
  summarises `failures[]` per run/cause, cached per build id; a matching dashboard feature. Separate design doc (04).
- **Scheduled jobs**: a jobs entry point reusing the same services, run as a K8s CronJob on the same image (doc 01).
- **Report retention**: S3 lifecycle rule (e.g. 90 days) to bound listing cost.
- **`summary.json` per run** from Drone if the run list ever gets slow.
