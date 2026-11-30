/**
 * Shape of the e2e `report.json` written by packages/pixels/test/e2e/reporters/summary-reporter.ts.
 * Kept in sync by hand; the reporter only ever adds fields, so newer fields are optional here.
 */
export type FailureCategory = "environment" | "regression" | "unknown";
export type TestStatus = "passed" | "failed" | "skipped" | "flaky";
export type RunMode = "mock" | "real";

export const RUN_MODES: readonly RunMode[] = ["mock", "real"];

export interface AttemptEntry {
    attempt: number;
    status: string;
    durationMs: number;
    error?: string;
}

export interface FailureEntry {
    title: string;
    file: string;
    line: number;
    reason: string;
    retries: number;
    category: FailureCategory;
    cause: string;
    errorLocation?: { file: string; line: number; column: number };
    snippet?: string;
    stack?: string;
    expected?: string;
    received?: string;
    failedStep?: string;
    attempts?: AttemptEntry[];
}

export interface AreaEntry {
    area: string;
    total: number;
    passed: number;
    failed: number;
}

export interface TestEntry {
    title: string;
    area: string;
    file: string;
    line: number;
    status: TestStatus;
    durationMs: number;
    retries: number;
}

export interface ReportMeta {
    finishedAt: string;
    status: string;
    environment: string;
    hostPage: string;
    cluster: string;
    tla: string;
    durationMs: number;
    mode: RunMode;
    branch: string | null;
    commit: string | null;
    buildNumber: string | null;
    buildLink: string | null;
}

export interface ReportTotals {
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    flaky: number;
}

export interface RunReport {
    meta: ReportMeta;
    totals: ReportTotals;
    areas: AreaEntry[];
    failures: FailureEntry[];
    flaky: string[];
    tests?: TestEntry[];
}

/** Identifies one uploaded run: the Drone branch and build number (the S3 key is derived from these). */
export interface RunKey {
    branch: string;
    build: string;
}

/** A run as seen in the storage listing, before any report body is read. */
export interface RunRef extends RunKey {
    /** Opaque, URL-safe id (see run-id.ts). */
    id: string;
    /** Epoch ms the report was stored; the listing order. */
    storedAt: number;
}

// ---- API responses ----

export interface RunSummary {
    id: string;
    meta: ReportMeta;
    totals: ReportTotals;
    passRate: number;
}

export interface RunPage {
    runs: RunSummary[];
    /** The offset to pass as ?offset= to get the next page; null when there are no more runs. */
    nextOffset: number | null;
    /** Runs whose report could not be read (unreadable or missing). */
    skipped: number;
}

/** One test in a run, with its failure detail merged in. */
export interface TestRow {
    /** Stable within a run: `<file>::<title>`. */
    key: string;
    title: string;
    area: string;
    file: string;
    line: number;
    status: TestStatus;
    durationMs?: number;
    retries: number;
    failure?: FailureEntry;
}

/** Failures sharing one root cause, largest group first. */
export interface CauseGroup {
    cause: string;
    category: FailureCategory;
    /** Error text of the first failure in the group (they share a cause). */
    reason: string;
    tests: Array<Pick<FailureEntry, "title" | "file" | "line" | "retries">>;
}

/** Per-status and per-failure-category counts for a single run. */
export interface RunCounts {
    passed: number;
    failed: number;
    skipped: number;
    flaky: number;
    // Failure category counts (subset of failed)
    environment: number;
    regression: number;
}

/** Everything the run page shows, derived once on the server. */
export interface RunAnalysis {
    /** Failed first, then flaky, then the rest, in reporter order. */
    tests: TestRow[];
    counts: RunCounts;
    causes: CauseGroup[];
    /** Most failures first, then alphabetically. */
    areas: AreaEntry[];
}

export interface RunDetail extends RunReport {
    id: string;
    passRate: number;
    analysis: RunAnalysis;
}

export interface TrendPoint {
    id: string;
    finishedAt: string;
    branch: string | null;
    buildNumber: string | null;
    passRate: number;
    failed: number;
    flaky: number;
    durationMs: number;
}

export interface TestHistoryEntry {
    title: string;
    area: string;
    failures: number;
    flakes: number;
    runs: number;
}

export interface TrendStats {
    runs: number;
    avgPassRate: number;
    avgDurationMs: number;
    /** Newest point, or null when there are no runs. */
    latest: TrendPoint | null;
}

export interface Trends {
    points: TrendPoint[];
    stats: TrendStats;
    mostFailing: TestHistoryEntry[];
    mostFlaky: TestHistoryEntry[];
    skipped: number;
}

/** Answer of the staff-only status endpoint; `reason` is a short error name such as `AccessDenied`, never a message. */
export interface StorageStatus {
    source: string;
    reachable: boolean;
    reason?: string;
}

export interface BranchSummary {
    branch: string;
    runs: number;
    latestStoredAt: string;
}
