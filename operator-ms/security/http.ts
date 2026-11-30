/**
 * Express middleware used by every incoming request:
 *   requestContext   — assigns a request ID and logs the completed request
 *   securityHeaders  — sets security headers (X-Content-Type-Options, CSP, etc.)
 *   notFoundHandler  — returns a 404 JSON error for unmatched routes
 *   errorHandler     — converts any thrown error into { error: { code, message, requestId } }
 */

import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";
import { HttpError, notFound } from "../shared/errors";
import { Logger } from "../shared/logger";

const REQUEST_ID_HEADER = "x-request-id";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

/**
 * Assigns a request ID to every request (reuses a valid incoming one so logs correlate
 * across service hops), attaches a request-scoped logger, and logs one line when the response finishes.
 */
export function requestContext(log: Logger): RequestHandler {
    return (req, res, next) => {
        const incoming = req.get(REQUEST_ID_HEADER);
        const requestId = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
        const requestLog = log.child({ requestId });

        res.locals.requestId = requestId;
        res.locals.log = requestLog;
        res.setHeader(REQUEST_ID_HEADER, requestId);

        const startedAt = Date.now();
        res.on("finish", () => {
            requestLog.info("request", {
                method: req.method,
                path: req.originalUrl.split("?")[0],
                status: res.statusCode,
                durationMs: Date.now() - startedAt,
            });
        });
        next();
    };
}

/** Sets security headers on every API response. */
export const securityHeaders: RequestHandler = (_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    res.setHeader("Cache-Control", "no-store");
    next();
};

/** Throws a 404 for any route not matched above it in the router. */
export const notFoundHandler: RequestHandler = (req) => {
    throw notFound(`No route for ${req.method} ${req.path}`);
};

/**
 * Converts thrown errors into a JSON response.
 * HttpErrors become their own status. 4xx errors from Express itself become 400. Everything else is 500.
 */
export const errorHandler: ErrorRequestHandler = (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const requestId = res.locals.requestId as string;
    const log = res.locals.log as Logger;

    if (error instanceof HttpError) {
        if (error.status >= 500) log.warn("request failed", { status: error.status, code: error.code, err: error });
        for (const [name, value] of Object.entries(error.headers)) res.setHeader(name, value);
        res.status(error.status).json({ error: { code: error.code, message: error.message, requestId } });
        return;
    }

    // Express itself throws 4xx errors for things like oversized request bodies
    const status = (error as { status?: number }).status;
    if (typeof status === "number" && status >= 400 && status < 500) {
        res.status(status).json({ error: { code: "BAD_REQUEST", message: "Invalid request", requestId } });
        return;
    }

    log.error("unhandled error", { err: error });
    res.status(500).json({ error: { code: "INTERNAL", message: "Internal error", requestId } });
};
