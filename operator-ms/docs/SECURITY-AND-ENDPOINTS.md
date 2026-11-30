# Security, Endpoints, and the Router Helpers

This document answers:
1. What is the main URL to open the dashboard UI?
2. How does security work overall (UI + backend)?
3. Is any authentication shared between the UI and the backend?
4. What is `uiGuard` and how does it use `isDocumentRequest`?
5. Does `access.ts` handle all security by itself?
6. What are the two helpers in `router.ts`?

---

## 1. The URL to open the dashboard

```
https://devportal-sit.paymentus.io/operator/home
```

Locally during development:

```
http://localhost:<portal-port>/operator/home
```

This path is hardcoded in `router.ts`:

```typescript
export const OPERATOR_UI_PATH = "/operator/home";
```

All sub-paths like `/operator/home/runs/abc123` and `/operator/home/trends` also serve the same React app — the React router handles those client-side. Only requests to `/operator/home/assets/` files return 404 if the file doesn't exist.

---

## 2. How security works — all three layers

There are **three separate layers** applied in order. Every request must pass all three.

```
Incoming request
       │
       ▼
┌─────────────────────────────────────────────┐
│  LAYER 1 — Environment guard                │
│  File: security/environment.ts              │
│                                             │
│  Is this server running on an allowed       │
│  hostname? (localhost / devportal-sit)      │
│                                             │
│  NO  → routes don't exist at all (404)      │
│  YES → continue to layer 2                  │
└─────────────────────────────────────────────┘
       │
       ▼
┌─────────────────────────────────────────────┐
│  LAYER 2 — Auth0 session check              │
│  File: security/access.ts (accessOf function)        │
│                                             │
│  Has the user signed in to the portal?      │
│  (checked via req.oidc from portal's        │
│  Auth0 middleware)                          │
│                                             │
│  NO  → UI pages: redirect to /login         │
│        API calls: 401 JSON response         │
│  YES → continue to layer 3                  │
└─────────────────────────────────────────────┘
       │
       ▼
┌─────────────────────────────────────────────┐
│  LAYER 3 — Allow-list check                 │
│  File: security/access.ts (isAllowedUser function)   │
│         security/allowed-users.ts (the list)         │
│                                             │
│  Is the signed-in user's email:             │
│  (a) listed in security/allowed-users.ts    │
│  (b) ending in @paymentus.com               │
│  (c) verified by Auth0?                     │
│                                             │
│  NO  → 403 FORBIDDEN                        │
│  YES → request goes through                 │
└─────────────────────────────────────────────┘
       │
       ▼
   Data / page served
```

---

## 3. Is authentication shared between UI and backend?

**Yes — completely.**

Both the UI pages and the API use the **same Auth0 session cookie** that the portal sets at login.

The key reason: the React dashboard and the JSON API are both served from the same domain (`devportal-sit.paymentus.io`). The browser sends cookies to the same origin automatically on every request — both page loads and API fetch calls.

From `operator-dashboard/src/lib/http.ts`:

```typescript
fetch(buildUrl(path, params), {
    credentials: "same-origin",   // ← tells browser to send the cookie
    headers: { Accept: "application/json" }
});
```

The Auth0 session is managed entirely by the portal. The operator code just reads `req.oidc.user` which the portal's own Auth0 middleware already populated on the request object. **The dashboard never does its own login, stores no tokens, and needs no separate auth setup.**

When the session expires mid-use, the next API call gets a `401` back, and the frontend auto-redirects the browser to `/login?fromUrl=<current-url>` so the user lands back where they were after re-login.

---

## 4. What is `uiGuard` and how does it use `isDocumentRequest`?

`uiGuard` is a middleware function in `security/access.ts`. It sits in front of every request to `/operator/home/*` and decides whether to allow, redirect, or block it.

Here is exactly where it is used in `router.ts`:

```typescript
app.use(
    OPERATOR_UI_PATH,          // "/operator/home"
    noStore,                   // ← defined in router.ts: sets Cache-Control: no-store
    uiGuard(                   // ← defined in security/access.ts
        options.development,
        allowed,
        isDocumentRequest      // ← defined in router.ts: passed IN to uiGuard as a parameter
    ),
    express.static(buildDir)   // serves the built dashboard files
);
```

Notice that `isDocumentRequest` is **passed as a parameter into `uiGuard`**, not imported by `security/access.ts`. That keeps `access.ts` free of any request-type logic; it just receives the function and uses it. Here is `uiGuard`'s full logic:

```typescript
export function uiGuard(
    development: boolean,
    allowed: ReadonlySet<string>,
    isDocumentRequest: (req: Request) => boolean   // ← receives the function as a parameter
): RequestHandler {
    return (req, res, next) => {
        const access = accessOf(req, development, allowed);  // check Auth0 + allow-list

        if (access === "allowed") return next();             // ✓ let it through

        if (access === "forbidden") {
            // Logged in but not on the list → plain 403
            res.status(403).type("text/plain").send("The operator dashboard is limited to approved users.");
            return;
        }

        // Anonymous user. Now use isDocumentRequest to decide the response:
        if (!isDocumentRequest(req)) {
            // Fetching a JS/CSS file while not logged in → 401 (not a redirect)
            // A redirect here would return login HTML instead of JS, breaking the app
            res.status(401).end();
            return;
        }
        // Navigating to a page while not logged in → redirect to login
        res.redirect("/login?fromUrl=" + encodeURIComponent(req.originalUrl));
    };
}
```

**Why does `uiGuard` need `isDocumentRequest`?**

When a browser loads a page it makes many requests — first the HTML, then the JS bundles, CSS files, and images. All of these hit the same `/operator/home/` path prefix. If an anonymous user hits the dashboard, we want different behaviour depending on what kind of request it is:

| Request type | What they asked for | What we return |
|---|---|---|
| Page navigation (`Sec-Fetch-Dest: document`) | The HTML shell | 302 redirect to `/login` |
| Script request (`Sec-Fetch-Dest: script`) | A JS bundle | 401 (plain, no redirect) |
| Style request (`Sec-Fetch-Dest: style`) | A CSS file | 401 (plain, no redirect) |

If we redirected a script request to `/login`, the browser would receive login HTML where it expected JavaScript. That causes confusing errors in the browser console. The plain `401` is the correct response for assets — the browser discards it and the redirect on the HTML request handles the actual login flow.

`isDocumentRequest(req)` reads the `Sec-Fetch-Dest` header to make this distinction.

---

## 5. Does `access.ts` handle all security by itself?

**No — security is spread across four files, all in `security/`:**

| File | What security job it does |
|------|--------------------------|
| `security/environment.ts` | **Environment guard** — decides whether the whole module is enabled at all. Runs once at startup. |
| `security/access.ts` | **Per-request auth and access control** — `apiGuard` and `uiGuard` run on every request. Checks Auth0 session and allow-list. |
| `security/allowed-users.ts` | **The allow-list data** — who is permitted. `access.ts` checks against this set. |
| `security/http.ts` | **HTTP security headers** — sets `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Content-Security-Policy` on every API response. |

So the full picture:

```
security/environment.ts   →  "Is this server allowed to run the dashboard at all?"
security/access.ts        →  "Is this specific request from an allowed user?"
security/allowed-users.ts →  "Here is the list of allowed users"
security/http.ts          →  "Add security headers to every API response"
```

`security/access.ts` is the main per-request file, but it does not stand alone.

---

## 6. What are the two helpers in `router.ts`?

Both are small private functions at the top of `router.ts`. The module imports nothing from the host portal.

### `isDocumentRequest(req)` — used inside `uiGuard`

```typescript
const isDocumentRequest = (req: Request): boolean => req.get("Sec-Fetch-Dest") === "document";
```

Tells whether the browser is navigating to a page or fetching a file. Browsers send the `Sec-Fetch-Dest` header themselves:
- `document` → page navigation → returns `true`
- `script`, `style`, `image`, `empty` (fetch) → returns `false`

**Used by:** `uiGuard` to decide between redirect-to-login and a plain 401 (section 4 above).

### `noStore` — applied before `uiGuard`

An Express middleware that sets `Cache-Control: no-store` on every response under `/operator/home/`: pages, JS/CSS files, login redirects and 403s. `express.static` and `res.sendFile` keep a header that is already set, so nothing there is cached.

**Purpose:** The HTML shell (`index.html`) points at JS/CSS files by hashed names (e.g. `index-abc123.js`). After a deploy those old files are gone. If a browser had cached the old `index.html`, it would ask for files that no longer exist and show a blank page. With `no-store`, every visit gets the current `index.html`.

**Trade-off:** the JS/CSS is also downloaded again on every visit. For a small internal tool that is fine.

---

## Summary

| Question | Short answer |
|----------|-------------|
| URL to open the UI | `https://devportal-sit.paymentus.io/operator/home` |
| How many security layers? | 3 — environment guard, Auth0 session, allow-list |
| Is auth shared between UI and API? | Yes — same Auth0 session cookie, same domain |
| What is `uiGuard`? | Middleware in `security/access.ts` that checks auth and uses `isDocumentRequest` to decide redirect vs 401 |
| Does `security/access.ts` own all security? | No — all 4 files in `security/` together form the full security layer |
| What is `isDocumentRequest`? | Tells uiGuard whether a request is a page navigation (redirect) or an asset fetch (401) |
| What is `noStore`? | Sets `Cache-Control: no-store` on everything under `/operator/home` |
| Does the module import anything from the host? | No. Both helpers are defined in `router.ts` |
