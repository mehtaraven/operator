/**
 * Minimal structured logger: one JSON object per line on stdout, which the cluster log pipeline indexes as-is.
 * Kept dependency-free on purpose; swap for pino later without touching call sites (same method shapes).
 */
export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

export interface Logger {
    debug(message: string, fields?: LogFields): void;
    info(message: string, fields?: LogFields): void;
    warn(message: string, fields?: LogFields): void;
    error(message: string, fields?: LogFields): void;
    /** A logger that adds `bindings` to every line (e.g. requestId). */
    child(bindings: LogFields): Logger;
}

export const LOG_LEVELS: readonly LogLevel[] = ["debug", "info", "warn", "error"];

const SEVERITY: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

type Sink = (line: string) => void;

const stdoutSink: Sink = (line) => process.stdout.write(`${line}\n`);

/** Errors don't JSON-serialize; keep the parts that help debugging. */
function serialize(fields: LogFields): LogFields {
    const out: LogFields = {};
    for (const [key, value] of Object.entries(fields)) {
        out[key] = value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value;
    }
    return out;
}

export function createLogger(level: LogLevel = "info", bindings: LogFields = {}, sink: Sink = stdoutSink): Logger {
    const threshold = SEVERITY[level];
    const write = (lineLevel: LogLevel, message: string, fields?: LogFields): void => {
        if (SEVERITY[lineLevel] < threshold) return;
        sink(JSON.stringify({ time: new Date().toISOString(), level: lineLevel, message, ...bindings, ...serialize(fields ?? {}) }));
    };
    return {
        debug: (message, fields) => write("debug", message, fields),
        info: (message, fields) => write("info", message, fields),
        warn: (message, fields) => write("warn", message, fields),
        error: (message, fields) => write("error", message, fields),
        child: (extra) => createLogger(level, { ...bindings, ...extra }, sink),
    };
}

/** For tests and callers that must not log. */
export const silentLogger: Logger = createLogger("error", {}, () => undefined);
