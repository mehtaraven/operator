/**
 * Registers the operator dashboard and API on the host Express app.
 *
 * HOW IT WORKS:
 * 1. Environment guard: checks whether this is an allowed host (localhost or SIT).
 *    If not, nothing is registered — the routes simply don't exist. This means
 *    the dashboard can never accidentally be enabled on any other host.
 *
 * 2. Settings + allow-list: resolved and validated once at startup. If anything
 *    is misconfigured (bad bucket name, malformed email list), the module stays
 *    disabled and logs the reason instead of taking the whole portal down.
 *
 * 3. Two things get mounted on the host app:
 *    - The JSON API at OPERATOR_API_PATH (with auth guard)
 *    - The React SPA files at OPERATOR_UI_PATH (with auth guard)
 */
import express, { Express, Request, RequestHandler } from "express";
import path from "path";
import { apiGuard, uiGuard } from "./security/access";
import { OPERATOR_ALLOWED_EMAILS, parseAllowedEmails } from "./security/allowed-users";
import { OPERATOR_API_PATH, createApiRouter } from "./api";
import { isOperatorEnvironment } from "./security/environment";
import { OperatorSettingsInput, resolveSettings } from "./settings";
import { ConfigError } from "./shared/errors";
import { createLogger } from "./shared/logger";

/** Dashboard pages and files (the built React app). */
export const OPERATOR_UI_PATH = "/operator/home";

// Two small helpers for serving the dashboard files. They live here so this module needs nothing from the host service.

/** True when the browser is navigating to a page (browsers send `Sec-Fetch-Dest` themselves), false for script, style and fetch requests. */
const isDocumentRequest = (req: Request): boolean => req.get("Sec-Fetch-Dest") === "document";

/** Nothing under /operator/home is cached: after a deploy a stale index.html would point at JS file names that no longer exist. */
const noStore: RequestHandler = (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
};

export interface OperatorHostOptions extends OperatorSettingsInput {
    /** The service's own public base URL (`--auth0-base-url`); decides whether this environment is allowed. */
    auth0BaseUrl?: string | null;
    /** Folder containing `operator/build` (the built dashboard). */
    uiBuildPath: string;
    /** Local development: no Auth0 session required (mirrors the portal's dev mode). */
    development: boolean;
}

/**
 * Registers the operator dashboard and API on the host app, but only in an allowed environment (see `environment.ts`):
 * anywhere else nothing is registered and `/operator/*` is a plain 404. Invalid optional settings or a malformed
 * allow-list also leave it disabled (logged) instead of taking the whole portal down. Returns whether it was registered.
 *
 * Call it before the portal's catch-all UI registration.
 */
export function registerOperator(app: Express, options: OperatorHostOptions): boolean {
    const log = createLogger("info", { service: "developer-portal-ms", module: "operator" });
    if (!isOperatorEnvironment(options.auth0BaseUrl)) {
        log.info("operator dashboard not enabled: this environment is not an allowed host");
        return false;
    }

    let settings: ReturnType<typeof resolveSettings>;
    let allowed: ReadonlySet<string>;
    try {
        settings = resolveSettings(options);
        allowed = parseAllowedEmails(OPERATOR_ALLOWED_EMAILS);
    } catch (error) {
        if (!(error instanceof ConfigError)) throw error;
        log.error(error.message);
        return false;
    }

    app.use(OPERATOR_API_PATH, apiGuard(options.development, allowed), createApiRouter(settings, log));

    const buildDir = path.resolve(options.uiBuildPath, "operator/build");
    app.use(
        OPERATOR_UI_PATH,
        noStore,
        uiGuard(options.development, allowed, isDocumentRequest),
        express.static(buildDir),
    );
    app.get(OPERATOR_UI_PATH + "/*", (req, res) => {
        // Client-side routes get the app shell; missing files and chunks get a plain, uncached 404.
        if (path.extname(req.path) || /^\/operator\/home\/assets(?:\/|$)/i.test(req.path)) {
            res.status(404).end();
            return;
        }
        res.sendFile(path.join(buildDir, "index.html"));
    });

    log.info("operator dashboard enabled", { source: settings.source });
    return true;
}
