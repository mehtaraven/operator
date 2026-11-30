# uiGuard — What It Is and Why It Exists

---

## One-line summary

`uiGuard` is the bouncer standing at the door of `/operator/home`.  
It decides who gets in and what happens to everyone else.

---

## Where it lives

```
operator-ms/
└── security/
    └── access.ts        ← uiGuard is defined here
└── router.ts        ← uiGuard is used here, applied to /operator/home/*
```

In `router.ts`:

```typescript
app.use(
    "/operator/home",
    noStore,                               // set Cache-Control: no-store
    uiGuard(development, allowed, isDocumentRequest),   // ← the bouncer
    express.static(buildDir)
);
```

---

## What would happen WITHOUT uiGuard

If you removed it, `express.static` would serve the dashboard files to everyone — no check at all.

- Anyone who knows the URL `https://devportal-sit.paymentus.io/operator/home` could open it
- No login required
- All internal test reports, branch names, build numbers, failure details — visible to anyone on the internet

The environment guard (`security/environment.ts`) only controls which *servers* the dashboard runs on.  
`uiGuard` controls which *people* can use it. You need both.

---

## The four scenarios uiGuard handles

### Scenario 1 — A stranger navigates to the dashboard (not logged in)

```
User types in browser:
https://devportal-sit.paymentus.io/operator/home
                    │
                    ▼  uiGuard runs

Logged in?            NO
Page navigation?      YES  (browser sends Sec-Fetch-Dest: document)
                    │
                    ▼
302 Redirect → /login?fromUrl=/operator/home

After login, Auth0 sends the user back to /operator/home automatically.
```

---

### Scenario 2 — That same stranger's browser fetches a JS or CSS file

When a browser first loads a page, it immediately fires off extra requests for
the JavaScript and CSS files referenced in the HTML — things like
`/operator/home/assets/index-abc123.js`. These requests happen in parallel
with or just after the first request.

```
Browser fetches:
/operator/home/assets/index-abc123.js
                    │
                    ▼  uiGuard runs

Logged in?            NO
Page navigation?      NO  (browser sends Sec-Fetch-Dest: script)
                    │
                    ▼
401  (plain empty response, no redirect)
```

**Why not redirect to login here too?**

If the browser requests a JavaScript file and gets back a `302 → /login`,
it follows the redirect and receives the login page HTML.
The browser then tries to execute that HTML *as JavaScript* — it crashes.
You get a wall of errors in the browser console and the page breaks.

The plain `401` is the correct response. The browser discards it,
the redirect from the HTML request handles the actual login flow,
and everything works cleanly.

---

### Scenario 3 — A logged-in user who is NOT on the allow-list

Someone is signed into the Developer Portal but their email is not in
`security/allowed-users.ts`.

```
User is logged into the portal.
Email: someone.else@paymentus.com
(not in the allow-list)
                    │
                    ▼  uiGuard runs

Logged in?            YES
On the allow-list?    NO
                    │
                    ▼
403 Forbidden
"The operator dashboard is limited to approved users."
```

Being logged into the portal is not enough on its own.
The user must also be explicitly named in the allow-list.

---

### Scenario 4 — A valid allowed user

```
User is logged in.
Email: ramehta@paymentus.com
(on the allow-list, verified, @paymentus.com domain)
                    │
                    ▼  uiGuard runs

Logged in?            YES
On the allow-list?    YES
                    │
                    ▼
next()  →  express.static serves the requested file
```

---

## The full decision tree

```
Request hits /operator/home/*
            │
            ▼
    Is development mode?
    ├── YES → next() (no auth check locally)
    └── NO
            │
            ▼
    Does req.oidc.isAuthenticated() return true?
    (is there a valid Auth0 session cookie?)
    │
    ├── NO → anonymous user
    │           │
    │           ▼
    │       isDocumentRequest(req)?
    │       ├── YES (page nav)  → 302 redirect to /login?fromUrl=...
    │       └── NO  (asset req) → 401 empty response
    │
    └── YES → logged-in user
                │
                ▼
            isAllowedUser(oidc.user, allowedSet)?
            (email verified + @paymentus.com + on the list)
            ├── NO  → 403 Forbidden
            └── YES → next() (serve the file)
```

---

## The two helpers around it

Both are defined at the top of `router.ts`. Nothing is imported from the host portal.

| Function | Where it is used | What it does |
|----------|-------------------|---------------------|
| `isDocumentRequest` | Passed into `uiGuard` as a parameter | `Sec-Fetch-Dest` is `document`? Decides: redirect anonymous users (page nav) vs return 401 (file fetch) |
| `noStore` | Applied by `router.ts` before `uiGuard` | Sets `Cache-Control: no-store` on everything under `/operator/home`, so browsers never keep an old `index.html` |

`uiGuard` itself only calls `isDocumentRequest`. `noStore` runs before it, in `router.ts`.

---

## Why is `isDocumentRequest` passed as a parameter?

```typescript
// router.ts defines it:
const isDocumentRequest = (req: Request): boolean => req.get("Sec-Fetch-Dest") === "document";

// Then passes it into uiGuard:
uiGuard(development, allowed, isDocumentRequest)

// access.ts receives it as a plain function parameter:
export function uiGuard(
    development: boolean,
    allowed: ReadonlySet<string>,
    isDocumentRequest: (req: Request) => boolean
): RequestHandler { ... }
```

This keeps `security/access.ts` about one thing, who is allowed in. It only imports Express types.

---

## Summary

| Question | Answer |
|----------|--------|
| What is uiGuard? | Middleware that checks every request to /operator/home/* |
| Is it needed? | Yes — without it the dashboard is open to anyone |
| What does it check? | Auth0 session (logged in?) then allow-list (permitted?) |
| What if not logged in and page nav? | Redirect to /login |
| What if not logged in and asset fetch? | 401 (no redirect — would break JS loading) |
| What if logged in but not on list? | 403 Forbidden |
| What if logged in and on list? | Let through |
| Which file defines it? | `security/access.ts` |
|---|---|
| Which file uses it? | `router.ts` |
| What is the allow-list? | 4 emails hardcoded in `security/allowed-users.ts` |
