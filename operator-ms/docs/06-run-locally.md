# 06 · Run it locally

**Status:** Living guide · **Date:** 2026-11-11

Short answer: **you never run a separate operator service.** The backend is a module inside developer-portal-ms. Locally you pick one of two ways, and you do **not** need the portal website (`apps/portal`, `npm start`) at all.

The dashboard sends its API calls to the full service on **port 7373** by default (Option B). For Option A set `DEVELOPER_PORTAL_MS=http://localhost:7575`.

## Option A: quickest, sample data (no Auth0, Mongo or Oracle)

Two terminals.

```powershell
# Terminal 1: the operator API alone, port 7575, reads dev/samples
cd services/developer-portal-ms
npm run dev:operator

# Terminal 2: the dashboard, port 4100, pointed at the standalone API
cd apps/operator-dashboard
npm install            # first time only
$env:DEVELOPER_PORTAL_MS = "http://localhost:7575"
npm run dev
```

Open **http://localhost:4100/operator/home/**.

This API has no login or allow-list: it is only for building the UI.

## Option B: through the full developer-portal-ms (the real module and guards)

Needs what the service needs to run locally (MongoDB and the rest, see the service README).

```powershell
# Terminal 1: the full service, port 7373, loads the operator module
cd services/developer-portal-ms
npm run dev

# Terminal 2: the dashboard (proxies to the full service on 7373 by default)
cd apps/operator-dashboard
npm run dev
```

Open **http://localhost:4100/operator/home/**.

- The module registers locally because the dev config sets `--auth0-base-url` to `http://localhost:7373/`, and `localhost` is on the allowed-host list.
- In development mode the service skips the login and the allow-list, so you are let in without Auth0. To see the allow-list work you need a real SIT-style session (the unit tests cover it: `npx jest modules/operator-ms`).
- Port 7373 itself serves the dashboard only if the built files exist at `<ui-build-path>/operator/build` (locally `dist/operator/build`, because the dev config sets `--ui-build-path ./dist`; in the container it is `/app`). Without them `http://localhost:7373/operator/home/` returns a 404 (checked: `ENOENT ... dist\operator\build\index.html`). Locally use port 4100 instead.

## Read the real S3 bucket instead of samples

Needs your own AWS access to `paymentus-web-sdk-e2e-reports` (region `us-west-2`).

```powershell
cd services/developer-portal-ms
$env:AWS_PROFILE = "<your-profile>"
$env:REPORT_SOURCE = "s3"
npm run dev:operator
```

Start the dashboard with `$env:DEVELOPER_PORTAL_MS = "http://localhost:7575"` as in Option A. Then open `http://localhost:7575/developer-portal/api/operator/reports/status`: `reachable: true` means it can read the bucket; otherwise the error name (for example `AccessDenied`) says why.

## Ports

| Port | What |
|---|---|
| 4100 | operator dashboard (Vite dev server) |
| 7575 | operator API alone (`npm run dev:operator`) |
| 7373 | full developer-portal-ms (`npm run dev`) |
| 4000 | portal website (`apps/portal`): **not needed** for the dashboard |

## Tests and checks

```powershell
cd services/developer-portal-ms
npx tsc --noEmit
npx jest modules/operator-ms --coverage=false     # no AWS needed: S3 is mocked

cd ../../apps/operator-dashboard
npm test
npm run build
```

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Dashboard loads but lists are empty or red banner | API not running, or `DEVELOPER_PORTAL_MS` points at the wrong port (the default is 7373, the full service); Vite's terminal shows `ECONNREFUSED` proxy errors when nothing listens there. Check the banner text and `/reports/status` |
| `EADDRINUSE` on 7575 or 4100 | An older dev server is still running; stop it |
| `/operator/home/` is a 404 on 7373 | The module is off (host not allowed, bad setting, or malformed allow-list; the service log says why), or the built dashboard is missing; use port 4100 |
| 403 on SIT | Signed in but not on `OPERATOR_ALLOWED_EMAILS`, or the Auth0 email is not verified |
| `npm install` hangs | Slow network or CodeArtifact login; use `--prefer-offline` |
