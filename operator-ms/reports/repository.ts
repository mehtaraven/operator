/**
 * The storage interface that all repository implementations must satisfy.
 * S3, local files, and any future backend are interchangeable through this interface.
 */

import { RunKey, RunRef, RunReport } from "./types";

export interface ReportRepository {
    /** Short name shown in the /status response (e.g. "s3", "local"). */
    readonly name: string;
    /** Returns every stored run, newest first. Reads the listing only — no report bodies. */
    listRuns(): Promise<readonly RunRef[]>;
    /** Returns the parsed report for a run, or undefined if missing/unreadable. Throws only if storage is down. */
    getReport(key: RunKey): Promise<RunReport | undefined>;
    /** One cheap storage request to verify credentials and connectivity. Throws an HttpError if unreachable. */
    ping(): Promise<void>;
}

/** Sort comparator: newest first, ties broken by id for a stable, deterministic order. */
export function compareNewestFirst(a: { storedAt: number; id: string }, b: { storedAt: number; id: string }): number {
    if (a.storedAt !== b.storedAt) return b.storedAt - a.storedAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Parses and validates a report.json string.
 * Returns undefined for bad JSON, missing required fields, invalid date, or negative counts.
 * One malformed upload cannot break every page because we always call this before using data.
 */
export function parseReport(text: string): RunReport | undefined {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return undefined; }

    if (typeof raw !== "object" || raw === null) return undefined;
    const r = raw as Record<string, unknown>;

    if (typeof r.meta !== "object" || r.meta === null) return undefined;
    if (typeof r.totals !== "object" || r.totals === null) return undefined;

    const meta = r.meta as Record<string, unknown>;
    const totals = r.totals as Record<string, unknown>;

    // finishedAt must be a parseable ISO date string
    if (typeof meta.finishedAt !== "string" || Number.isNaN(Date.parse(meta.finishedAt))) return undefined;

    // All count fields must be non-negative finite numbers
    for (const field of ["total", "passed", "failed", "skipped", "flaky"]) {
        const v = totals[field];
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return undefined;
    }

    // Default optional list fields to empty arrays so callers never need to null-check
    return {
        ...(raw as unknown as RunReport),
        areas:    Array.isArray(r.areas)    ? (r.areas    as RunReport["areas"])    : [],
        failures: Array.isArray(r.failures) ? (r.failures as RunReport["failures"]) : [],
        flaky:    Array.isArray(r.flaky)    ? (r.flaky    as string[])              : [],
    };
}
