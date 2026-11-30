/**
 * Minimal structured logger: writes one JSON object per line to stdout.
 *
 * Why not use a library? This module lives inside the portal server and cannot add
 * its own dependencies. This logger is dependency-free and has the same method shapes
 * as pino, so it can be swapped later without touching call sites.
 *
 * Usage:
 *   const log = createLogger("info", { service: "my-service" });
 *   log.info("started", { port: 3000 });
 *   const reqLog = log.child({ requestId: "x" }); // adds requestId to every line
 */

export interface Logger {
    debug(message: string, fields?: Record<string, unknown>): void;
    info(message: string, fields?: Record<string, unknown>): void;
    warn(message: string, fields?: Record<string, unknown>): void;
    error(message: string, fields?: Record<string, unknown>): void;
    /** Returns a new logger that merges `bindings` into every log line. */
    child(bindings: Record<string, unknown>): Logger;
}

type LogLevel = "debug" | "info" | "warn" | "error";
const SEVERITY: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Converts Error objects to plain objects so they JSON-serialize with useful fields. */
function serializeFields(fields: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(fields)) {
        out[key] = value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value;
    }
    return out;
}

/** Creates a structured JSON logger at the given minimum level. */
export function createLogger(
    level: LogLevel = "info",
    bindings: Record<string, unknown> = {},
    sink = (line: string) => process.stdout.write(`${line}\n`),
): Logger {
    const threshold = SEVERITY[level];
    const write = (lineLevel: LogLevel, message: string, fields?: Record<string, unknown>): void => {
        if (SEVERITY[lineLevel] < threshold) return;
        sink(JSON.stringify({ time: new Date().toISOString(), level: lineLevel, message, ...bindings, ...serializeFields(fields ?? {}) }));
    };
    return {
        debug: (message, fields) => write("debug", message, fields),
        info:  (message, fields) => write("info",  message, fields),
        warn:  (message, fields) => write("warn",  message, fields),
        error: (message, fields) => write("error", message, fields),
        child: (extra) => createLogger(level, { ...bindings, ...extra }, sink),
    };
}
