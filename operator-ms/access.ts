import type { Request, RequestHandler } from "express";

const ALLOWED_METHODS = ["GET", "HEAD"];
const COMPANY_EMAIL_DOMAIN = "@paymentus.com";

/** The parts of the Auth0 session user the access rule reads. */
export interface SessionUser {
    email?: unknown;
    email_verified?: unknown;
}

/**
 * Whether this signed-in user may use the dashboard: a verified email on the company domain AND on the allow-list (`allowed` comes
 * from `parseAllowedEmails`, so it is already lower-case). The domain check stays even though the list is explicit, so a mistaken
 * entry for a non-company address can never grant access.
 */
export function isAllowedUser(user: SessionUser | undefined | null, allowed: ReadonlySet<string>): boolean {
    if (!user || user.email_verified !== true || typeof user.email !== "string") return false;
    const email = user.email.trim().toLowerCase();
    return email.endsWith(COMPANY_EMAIL_DOMAIN) && allowed.has(email);
}

export type Access = "allowed" | "anonymous" | "forbidden";

/** `development` mirrors the portal's dev mode: no Auth0 session is required locally. */
export function accessOf(req: Request, development: boolean, allowed: ReadonlySet<string>): Access {
    if (development) return "allowed";
    const oidc = (req as any).oidc;
    if (!oidc?.isAuthenticated?.()) return "anonymous";
    return isAllowedUser(oidc.user, allowed) ? "allowed" : "forbidden";
}

const apiError = (res: Parameters<RequestHandler>[1], status: number, code: string, message: string): void => {
    res.status(status).json({ error: { code, message } });
};

/** API: read-only (GET/HEAD), signed in, on the allow-list. */
export function apiGuard(development: boolean, allowed: ReadonlySet<string>): RequestHandler {
    return (req, res, next) => {
        if (!ALLOWED_METHODS.includes(req.method)) {
            res.setHeader("Allow", ALLOWED_METHODS.join(", "));
            return apiError(res, 405, "METHOD_NOT_ALLOWED", "The operator API is read-only");
        }
        const access = accessOf(req, development, allowed);
        if (access === "anonymous") return apiError(res, 401, "LOGIN_REQUIRED", "Sign in to the Developer Portal");
        if (access === "forbidden") return apiError(res, 403, "FORBIDDEN", "The operator dashboard is limited to approved users");
        next();
    };
}

/**
 * Dashboard pages and files: allowed users get through; signed-out browsers navigating to a page are sent to login; scripts and
 * styles get a plain 401 (a redirect to Auth0 would hand them cross-origin login HTML); signed-in users who are not on the
 * allow-list get 403. `isDocumentRequest` is supplied by the host (portal-ui) so this file has no host imports.
 */
export function uiGuard(development: boolean, allowed: ReadonlySet<string>, isDocumentRequest: (req: Request) => boolean): RequestHandler {
    return (req, res, next) => {
        const access = accessOf(req, development, allowed);
        if (access === "allowed") return next();
        if (access === "forbidden") {
            res.status(403).type("text/plain").send("The operator dashboard is limited to approved users.");
            return;
        }
        if (!isDocumentRequest(req)) {
            res.status(401).end();
            return;
        }
        res.redirect("/login?fromUrl=" + encodeURIComponent(req.originalUrl));
    };
}
