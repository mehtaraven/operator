/**
 * Access control middleware for the operator dashboard.
 *
 * A user is allowed in only if ALL THREE are true:
 *   1. They have an active Auth0 session (signed into the Developer Portal).
 *   2. Their email is verified.
 *   3. Their email is in security/allowed-users.ts AND ends in @paymentus.com.
 *
 * The @paymentus.com domain check is a safety net: even a mistaken allow-list
 * entry for a non-company address still can't grant access.
 */

import type { Request, RequestHandler } from "express";

const ALLOWED_METHODS = ["GET", "HEAD"];
const COMPANY_DOMAIN = "@paymentus.com";

/** Returns true if this signed-in user is on the allow-list. */
function isAllowedUser(user: unknown, allowed: ReadonlySet<string>): boolean {
    if (!user || typeof user !== "object") return false;
    const { email, email_verified } = user as Record<string, unknown>;
    if (email_verified !== true || typeof email !== "string") return false;
    const normalised = email.trim().toLowerCase();
    return normalised.endsWith(COMPANY_DOMAIN) && allowed.has(normalised);
}

type Access = "allowed" | "anonymous" | "forbidden";

function accessOf(req: Request, development: boolean, allowed: ReadonlySet<string>): Access {
    if (development) return "allowed";
    const oidc = (req as any).oidc;
    if (!oidc?.isAuthenticated?.()) return "anonymous";
    return isAllowedUser(oidc.user, allowed) ? "allowed" : "forbidden";
}

function apiError(res: Parameters<RequestHandler>[1], status: number, code: string, message: string): void {
    res.status(status).json({ error: { code, message } });
}

/**
 * Middleware for the JSON API.
 * Write methods → 405. Anonymous → 401. Not on list → 403.
 */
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
 * Middleware for dashboard pages and static files.
 * Anonymous page navigation → redirect to login.
 * Anonymous scripts/styles → 401 (a redirect would return login HTML instead of JS/CSS).
 * Not on list → 403.
 */
export function uiGuard(development: boolean, allowed: ReadonlySet<string>, isDocumentRequest: (req: Request) => boolean): RequestHandler {
    return (req, res, next) => {
        const access = accessOf(req, development, allowed);
        if (access === "allowed") return next();
        if (access === "forbidden") {
            res.status(403).type("text/plain").send("The operator dashboard is limited to approved users.");
            return;
        }
        if (!isDocumentRequest(req)) { res.status(401).end(); return; }
        res.redirect("/login?fromUrl=" + encodeURIComponent(req.originalUrl));
    };
}
