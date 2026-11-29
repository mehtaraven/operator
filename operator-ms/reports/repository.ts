import { CursorPosition } from "./run-id";
import { RunKey, RunRef, RunReport } from "./types";

/**
 * Where reports are stored. The service depends only on this, so S3, local files and the caching decorator are
 * interchangeable (and tests need no AWS).
 */
export interface ReportRepository {
    readonly name: string;
    /**
     * Every stored run, newest first (`compareNewestFirst`). Reads the listing only, never report bodies.
     * Read-only because cached listings are shared between requests.
     */
    listRuns(): Promise<readonly RunRef[]>;
    /**
     * The report for a run; `undefined` when it does not exist or is unreadable/corrupt (logged by the adapter).
     * Throws only when storage itself is unavailable.
     */
    getReport(key: RunKey): Promise<RunReport | undefined>;
    /**
     * Cheap reachability check that bypasses any cache (one tiny storage request). Resolves when storage can be
     * listed; throws an `HttpError` whose `reason` says why not (e.g. the S3 error name `AccessDenied`).
     */
    ping(): Promise<void>;
}

/** Listing order: newest first, ties broken by id so the order (and cursors) are deterministic. */
export function compareNewestFirst(a: CursorPosition, b: CursorPosition): number {
    if (a.storedAt !== b.storedAt) return b.storedAt - a.storedAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * Validates the minimum the dashboard needs and defaults optional lists, so one malformed upload cannot break
 * every page. Returns undefined for anything that is not a usable report.
 */
export function parseReport(text: string): RunReport | undefined {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return undefined;
    }
    if (!isObject(raw) || !isObject(raw.meta) || !isObject(raw.totals)) return undefined;
    const { meta, totals } = raw;
    if (typeof meta.finishedAt !== "string" || Number.isNaN(Date.parse(meta.finishedAt))) return undefined;
    if (!["total", "passed", "failed", "skipped", "flaky"].every((field) => isCount(totals[field]))) return undefined;
    return {
        ...(raw as unknown as RunReport),
        areas: Array.isArray(raw.areas) ? (raw.areas as RunReport["areas"]) : [],
        failures: Array.isArray(raw.failures) ? (raw.failures as RunReport["failures"]) : [],
        flaky: Array.isArray(raw.flaky) ? (raw.flaky as string[]) : [],
    };
}
