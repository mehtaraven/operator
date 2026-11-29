import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";
import { HttpError, notFound } from "./errors";
import { Logger } from "./logger";

const REQUEST_ID_HEADER = "x-request-id";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

/** Per-request values handlers can rely on (stored on `res.locals`). */
export interface RequestContext {
    requestId: string;
    log: Logger;
}

export const contextOf = (res: Response): RequestContext => res.locals as RequestContext;

/**
 * Assigns a request id (reusing a well-formed incoming one so logs correlate across hops), a request-scoped logger,
 * and logs one line per completed request.
 */
export function requestContext(log: Logger): RequestHandler {
    return (req, res, next) => {
        const incoming = req.get(REQUEST_ID_HEADER);
        const requestId = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
        const requestLog = log.child({ requestId });
        Object.assign(res.locals, { requestId, log: requestLog } satisfies RequestContext);
        res.setHeader(REQUEST_ID_HEADER, requestId);

        const startedAt = process.hrtime.bigint();
        res.on("finish", () => {
            const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
            requestLog.info("request", {
                method: req.method,
                path: req.originalUrl.split("?")[0],
                status: res.statusCode,
                durationMs: Math.round(durationMs),
            });
        });
        next();
    };
}

/** JSON-only API: lock down sniffing, framing and caching defaults. Routes may relax Cache-Control. */
export const securityHeaders: RequestHandler = (_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    res.setHeader("Cache-Control", "no-store");
    next();
};

export const notFoundHandler: RequestHandler = (req) => {
    throw notFound(`No route for ${req.method} ${req.path}`);
};

/** The single place errors become responses: `{ error: { code, message, requestId } }`. */
export const errorHandler: ErrorRequestHandler = (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const { requestId, log } = contextOf(res);
    if (error instanceof HttpError) {
        if (error.status >= 500) log.warn("request failed", { status: error.status, code: error.code, err: error });
        for (const [name, value] of Object.entries(error.headers)) res.setHeader(name, value);
        res.status(error.status).json({ error: { code: error.code, message: error.message, requestId } });
        return;
    }
    // Malformed requests rejected by Express itself carry a 4xx status.
    const status = (error as { status?: number }).status;
    if (typeof status === "number" && status >= 400 && status < 500) {
        res.status(status).json({ error: { code: "BAD_REQUEST", message: "Invalid request", requestId } });
        return;
    }
    log.error("unhandled error", { err: error });
    res.status(500).json({ error: { code: "INTERNAL", message: "Internal error", requestId } });
};
