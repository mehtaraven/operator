/**
 * Error types used throughout the module.
 *
 * Routes throw these; the error handler in http.ts turns them into the
 * uniform JSON envelope: { error: { code, message, requestId } }.
 * Anything that is not an HttpError becomes a 500 without leaking details.
 */

/** An error that carries its HTTP status code and a machine-readable code string. */
export class HttpError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly headers: Readonly<Record<string, string>> = {},
        /** Short machine-readable cause for diagnostics (e.g. the S3 error name "AccessDenied"). Never sent in normal responses. */
        readonly reason?: string,
    ) {
        super(message);
        this.name = "HttpError";
    }
}

/** 400 — the request was invalid (bad param, bad ID, etc.). */
export const badRequest = (message: string): HttpError => new HttpError(400, "BAD_REQUEST", message);

/** 404 — the requested resource does not exist. */
export const notFound = (message: string): HttpError => new HttpError(404, "NOT_FOUND", message);

/** 503 — a dependency (S3) failed and no cached answer is available. Clients should retry. */
export const upstreamUnavailable = (message: string, retryAfterSeconds: number, reason?: string): HttpError =>
    new HttpError(503, "UPSTREAM_UNAVAILABLE", message, { "Retry-After": String(retryAfterSeconds) }, reason);

/** Thrown when module settings or the email list are invalid at startup. Caught in router.ts. */
export class ConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ConfigError";
    }
}
