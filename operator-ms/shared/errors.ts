/**
 * Errors that carry their HTTP meaning. Services throw these; the router's error handler turns them into the uniform
 * envelope `{ error: { code, message, requestId } }`. Anything else becomes a 500 without leaking details.
 */
export class HttpError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly headers: Readonly<Record<string, string>> = {},
        /** Short machine-readable cause for staff diagnostics (e.g. the S3 error name). Never sent in normal error responses. */
        readonly reason?: string,
    ) {
        super(message);
        this.name = new.target.name;
    }
}

export const badRequest = (message: string): HttpError => new HttpError(400, "BAD_REQUEST", message);

export const notFound = (message: string): HttpError => new HttpError(404, "NOT_FOUND", message);

/** A dependency (S3, ...) failed and no cached answer could stand in. Clients should retry later. */
export const upstreamUnavailable = (message: string, retryAfterSeconds = 5, reason?: string): HttpError =>
    new HttpError(503, "UPSTREAM_UNAVAILABLE", message, { "Retry-After": String(retryAfterSeconds) }, reason);

/** Invalid module settings. The module logs it and stays disabled (fail closed) instead of taking the portal down. */
export class ConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ConfigError";
    }
}
