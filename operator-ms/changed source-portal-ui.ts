import express, { Express, Request, RequestHandler, Response } from "express";
import path from "path";

const NO_STORE = "private, no-store, no-cache, must-revalidate";

export const noStore: RequestHandler = (_req, res, next) => {
    res.setHeader("Cache-Control", NO_STORE);
    next();
};

// Register before OIDC: callback/login redirects can finish the response there.
export function registerUiCachePolicy(app: Express): void {
    app.use(["/home", "/operator/home", "/login", "/logout", "/signup", "/callback"], noStore);
}

export function isDocumentRequest(req: Request): boolean {
    if (req.method !== "GET" && req.method !== "HEAD") return false;
    const destination = req.get("Sec-Fetch-Dest");
    if (destination) return destination === "document" || destination === "iframe";
    const mode = req.get("Sec-Fetch-Mode");
    if (mode) return mode === "navigate";
    // Older clients lack Fetch Metadata. Do not interpret Accept: */* as HTML.
    return /\btext\/html\b/i.test(req.get("Accept") || "") &&
        (!path.extname(req.path) || /\.html?$/i.test(req.path));
}

export function spaCacheHeaders(res: Response, filePath: string): void {
    if (/\.html?$/i.test(filePath)) {
        res.setHeader("Cache-Control", NO_STORE);
    } else if (/[\\/]assets[\\/]/.test(filePath) && /[.-][a-f0-9]{8,}\./i.test(path.basename(filePath))) {
        res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    } else {
        // An assets directory alone does not guarantee a content-hashed filename.
        res.setHeader("Cache-Control", "private, no-cache");
    }
}

export function registerPortalUi(app: Express, uiBuildPath: string, development: boolean): void {
    const authorize: RequestHandler = (req, res, next) => {
        if (development || req.oidc?.isAuthenticated()) return next();
        // A script redirected to Auth0 receives cross-origin login HTML (ORB).
        // Only document navigations can complete an interactive login.
        if (!isDocumentRequest(req)) {
            res.status(401).end();
            return;
        }
        res.redirect("/login?fromUrl=" + encodeURIComponent(req.originalUrl));
    };

    app.use("/home", noStore, authorize,
        express.static(path.resolve(uiBuildPath, "portal/build"), { setHeaders: spaCacheHeaders }));

    app.get("/home/*", (req, res) => {
        // Missing chunks must not receive the SPA's HTML or a cacheable 404.
        if (path.extname(req.path) || /^\/home\/assets(?:\/|$)/i.test(req.path)) {
            res.status(404).end();
            return;
        }
        res.sendFile(path.resolve(uiBuildPath, "portal/build/index.html"));
    });

    app.use("/", express.static(path.resolve(uiBuildPath, "landing/build"), { setHeaders: spaCacheHeaders }));
}
